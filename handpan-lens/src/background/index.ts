/**
 * Handpan Lens — background JSContext entry point.
 *
 * Numbered handpan tablature (1–8 around the rim, 9 = centre ding) on
 * the G1 lens, transcript-style: the current note is highlighted and
 * the app advances only when it hears that note through the glasses
 * microphone. Pitch detection is on-device autocorrelation matched
 * against a calibration profile Charlie records by striking each note
 * once. Audio is never recorded, saved or sent anywhere; the only
 * stored data is calibration pitches + settings on the phone.
 *
 * Listening starts only on an explicit Start (phone button or Galaxy
 * Watch button tap via G1_TOGGLE) and never resumes by itself. Watch
 * long press (G1_AI) restarts the piece. The rotating bezel
 * (G1_SCROLL_DOWN/UP) changes piece — except in manual mode, where it
 * steps forward/back a note. Temple taps are not delivered to
 * miniapps on Charlie's G1, so nothing relies on them and no tap
 * instructions appear on the lens.
 *
 * Honest limit: Mentra mic chunks may arrive as LC3 rather than PCM
 * depending on the phone's mic mode. Compressed audio cannot be pitch
 * analysed here, so the app says so plainly and offers manual mode
 * (bezel/phone advance) instead of pretending to listen.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AppState, AppStatus, Channels, Settings} from "../shared/channels"
import {
  PIECES,
  findPiece,
  hearNote,
  lensLines,
  manualAdvance,
  newPlayer,
  pieceNotes,
  stepBack,
  stepPieceIndex,
  type PlayerState,
} from "../shared/music"
import {
  OnsetDetector,
  calibratedCount,
  centsBetween,
  classifyFormat,
  decodeBase64,
  decodePcm,
  emptyProfile,
  estimatePitch,
  matchNote,
  rms,
  type NoteProfile,
} from "../shared/pitch"

const STORAGE_KEY = "handpan-lens-v1"
const WATCH_DEBOUNCE_MS = 250
const DEFAULT_SAMPLE_RATE = 16000
/** Analyse the ring this long after a strike starts. */
const ANALYSE_AFTER_SEC = 0.22
const ANALYSE_WINDOW_SEC = 0.3

type WatchCommand = "next" | "prev" | "top" | "toggle" | "ai"

function matchWatchCommand(title: string, content: string): WatchCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_TOGGLE")) return "toggle"
  if (haystack.includes("G1_AI")) return "ai"
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>

  let status: AppStatus = "stopped"
  let pieceId = PIECES[0].id
  let player: PlayerState = newPlayer()
  let profile: NoteProfile = emptyProfile()
  let settings: Settings = {
    sensitivity: "medium",
    loop: false,
    manualMode: false,
    centreLabel: "ding",
  }
  let message = ""
  let error = ""
  let calibrationQueue: number[] = []
  let calibratingNote: number | null = null

  // Audio pipeline state (memory only; cleared on stop).
  let unsubscribeMic: (() => void) | null = null
  let detector = new OnsetDetector(DEFAULT_SAMPLE_RATE)
  let sampleRate = DEFAULT_SAMPLE_RATE
  let buffer: number[] = []
  let bufferBaseSample = 0
  let nextSampleIndex = 0
  let pendingOnset: {atSample: number; analyseAtSample: number} | null = null
  let messageTimer: ReturnType<typeof setTimeout> | null = null
  let lastLevelPushAt = 0

  // Diagnostics
  let audioFormat = ""
  let compressedAudio = false
  let reportedSampleRate: number | null = null
  let sampleRateAssumed = false
  let lastChunkBytes = 0
  let chunkCount = 0
  let level = 0
  let lastPitchHz: number | null = null
  let lastMatchedNote: number | null = null
  let lastConfidence: number | null = null
  let lastHeardAt: number | null = null
  let onsetCount = 0
  let lastInput: string | null = null
  let lastWatchCommand: string | null = null
  let watchCount = 0
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let lastLensText = ""

  const piece = () => findPiece(pieceId)
  const notes = () => pieceNotes(piece())
  const expectedNote = (): number | null =>
    player.finished ? null : (notes()[player.position] ?? null)

  function snapshot(): AppState {
    return {
      status,
      pieceId,
      position: player.position,
      totalNotes: notes().length,
      expectedNote: expectedNote(),
      mistakes: player.mistakes,
      loops: player.loops,
      profile: [...profile],
      calibratedCount: calibratedCount(profile),
      calibratingNote,
      settings: {...settings},
      message,
      error,
      diagnostics: {
        audioFormat,
        compressedAudio,
        sampleRate: reportedSampleRate,
        sampleRateAssumed,
        lastChunkBytes,
        chunkCount,
        level,
        noiseFloor: detector.floor,
        lastPitchHz,
        lastMatchedNote,
        lastConfidence,
        lastHeardAt,
        onsetCount,
        lastInput,
        lastWatchCommand,
        watchCount,
        hasMicPermission: session.mic.hasPermission,
        hasNotificationPermission: session.phone.notifications.hasPermission,
      },
    }
  }

  function pushState(): void {
    ui.send("state", snapshot())
  }

  // ---- lens ------------------------------------------------------------------

  function statusLine(): string {
    if (message) return message
    switch (status) {
      case "listening":
        return "● Listening — play the big note"
      case "manual":
        return "Manual — bezel or phone Next"
      case "calibrating":
        return "● Listening for calibration"
      case "complete":
        return "Finished — Start to play again"
      default:
        return calibratedCount(profile) === 9 || settings.manualMode
          ? "Paused — Start on phone or watch"
          : "Calibrate notes 1–9 to begin"
    }
  }

  function lensText(): string {
    if (status === "calibrating" && calibratingNote !== null) {
      const done = calibratedCount(profile)
      return [
        "Handpan Lens — calibrate",
        `Play note ${calibratingNote}${calibratingNote === 9 ? ` (${settings.centreLabel}, centre)` : ""}`,
        "Strike it once, let it ring",
        `${done}/9 notes calibrated`,
        message || "● Listening…",
      ].join("\n")
    }
    return lensLines({
      title: piece().title,
      notes: notes(),
      position: player.position,
      finished: player.finished,
      statusLine: statusLine(),
      centreLabel: settings.centreLabel,
    }).join("\n")
  }

  function renderLens(): void {
    const text = lensText()
    if (text === lastLensText) return
    lastLensText = text
    const d = session.capabilities?.display
    void session.display.render([
      {
        type: "text",
        id: "body",
        box: {x: 0, y: 0, w: d?.width ?? 576, h: d?.height ?? 288},
        text,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function refresh(): void {
    pushState()
    renderLens()
  }

  function showMessage(text: string, sticky = false): void {
    message = text
    if (messageTimer) clearTimeout(messageTimer)
    messageTimer = null
    if (!sticky && text) {
      messageTimer = setTimeout(() => {
        message = ""
        refresh()
      }, 3500)
    }
  }

  // ---- persistence (calibration + settings only, on the phone) ----------------

  async function loadStored(): Promise<void> {
    try {
      const raw = await session.storage.get(STORAGE_KEY)
      if (!raw) return
      const stored = JSON.parse(raw) as {
        profile?: (number | null)[]
        settings?: Partial<Settings>
        pieceId?: string
      }
      if (Array.isArray(stored.profile)) {
        const loaded = emptyProfile()
        for (let note = 1; note <= 9; note++) {
          const hz = stored.profile[note]
          loaded[note] =
            typeof hz === "number" && hz >= 50 && hz <= 2000 ? hz : null
        }
        profile = loaded
      }
      if (stored.settings) settings = {...settings, ...stored.settings}
      if (stored.pieceId && PIECES.some((p) => p.id === stored.pieceId)) {
        pieceId = stored.pieceId
      }
      detector.sensitivity = settings.sensitivity
    } catch {
      // A corrupt stored value must not stop the app opening.
    }
    refresh()
  }

  function saveStored(): void {
    void session.storage
      .set(STORAGE_KEY, JSON.stringify({profile, settings, pieceId}))
      .catch(() => {})
  }

  // ---- audio pipeline ----------------------------------------------------------

  function resetAudio(): void {
    buffer = []
    bufferBaseSample = 0
    nextSampleIndex = 0
    pendingOnset = null
    level = 0
    detector.reset()
  }

  function startMic(): void {
    if (unsubscribeMic) return
    resetAudio()
    unsubscribeMic = session.mic.onAudioChunk((chunk) => {
      try {
        onAudioChunk(chunk.data, chunk.sampleRate, chunk.format)
      } catch {
        // One bad chunk must not kill listening.
      }
    })
  }

  function stopMic(): void {
    unsubscribeMic?.()
    unsubscribeMic = null
    try {
      session.mic.stop()
    } catch {
      // Already stopped.
    }
    resetAudio()
  }

  function onAudioChunk(
    data: string,
    chunkSampleRate: number | undefined,
    format: string | undefined,
  ): void {
    chunkCount += 1
    if (format) audioFormat = format
    const kind = classifyFormat(format)
    if (kind === "compressed") {
      compressedAudio = true
      error =
        `Audio format "${format}" is compressed — pitch detection needs PCM. ` +
        "Use manual mode (bezel/phone advance), or check Mentra mic settings."
      stopListening()
      showMessage("Compressed audio — manual mode only", true)
      refresh()
      return
    }
    compressedAudio = false

    if (chunkSampleRate && chunkSampleRate > 0) {
      reportedSampleRate = chunkSampleRate
      sampleRateAssumed = false
      if (chunkSampleRate !== sampleRate) {
        sampleRate = chunkSampleRate
        detector.setSampleRate(sampleRate)
      }
    } else if (reportedSampleRate === null) {
      sampleRateAssumed = true
    }

    const bytes = decodeBase64(data)
    lastChunkBytes = bytes.length
    const samples = decodePcm(bytes, kind === "unknown" ? "pcm16" : kind)
    if (samples.length === 0) return
    level = rms(samples)

    const chunkStart = nextSampleIndex
    for (let i = 0; i < samples.length; i++) buffer.push(samples[i])
    nextSampleIndex += samples.length
    // Keep about 2.5 seconds; older audio is dropped, never stored.
    const maxBuffer = Math.round(sampleRate * 2.5)
    if (buffer.length > maxBuffer) {
      const drop = buffer.length - maxBuffer
      buffer.splice(0, drop)
      bufferBaseSample += drop
    }

    const onset = detector.feed(samples, chunkStart)
    if (onset && !pendingOnset) {
      onsetCount += 1
      pendingOnset = {
        atSample: onset.atSample,
        analyseAtSample: onset.atSample + Math.round(sampleRate * ANALYSE_AFTER_SEC),
      }
    }
    if (pendingOnset && nextSampleIndex >= pendingOnset.analyseAtSample) {
      const pending = pendingOnset
      pendingOnset = null
      analyseStrike(pending.atSample)
      return
    }

    const now = Date.now()
    if (now - lastLevelPushAt > 600) {
      lastLevelPushAt = now
      pushState()
    }
  }

  /** Extract the ring after a strike and estimate its pitch. */
  function analyseStrike(atSample: number): void {
    const start = Math.max(
      bufferBaseSample,
      atSample + Math.round(sampleRate * 0.03),
    )
    const end = Math.min(
      nextSampleIndex,
      atSample + Math.round(sampleRate * ANALYSE_WINDOW_SEC),
    )
    if (end - start < 512) return
    let window = buffer.slice(start - bufferBaseSample, end - bufferBaseSample)
    let rate = sampleRate
    // Decimate high sample rates so autocorrelation stays cheap.
    while (rate > 24000 && window.length > 1024) {
      const half: number[] = []
      for (let i = 0; i + 1 < window.length; i += 2) {
        half.push((window[i] + window[i + 1]) / 2)
      }
      window = half
      rate = Math.round(rate / 2)
    }
    const estimate = estimatePitch(window, rate)
    lastHeardAt = Date.now()
    if (!estimate) {
      lastPitchHz = null
      lastMatchedNote = null
      lastConfidence = null
      showMessage("Heard a strike — pitch unclear")
      refresh()
      return
    }
    lastPitchHz = Math.round(estimate.hz * 10) / 10
    lastConfidence = Math.round(estimate.confidence * 100) / 100

    if (status === "calibrating" && calibratingNote !== null) {
      acceptCalibration(estimate.hz, estimate.confidence)
      return
    }
    if (status !== "listening") {
      refresh()
      return
    }

    const match = matchNote(estimate.hz, estimate.confidence, profile)
    if (!match) {
      lastMatchedNote = null
      showMessage(`Heard ${Math.round(estimate.hz)} Hz — no note matched`)
      refresh()
      return
    }
    lastMatchedNote = match.note
    const expected = expectedNote()
    const result = hearNote(player, notes(), match.note, settings.loop)
    if (result === "wrong") {
      showMessage(`Heard ${match.note} — need ${expected}`)
    } else if (result === "finished") {
      status = "complete"
      stopMic()
      showMessage("♪ Finished — well played", true)
    } else if (result === "looped") {
      showMessage(`Loop ${player.loops + 1} — keep going`)
    } else {
      showMessage(`✓ ${match.note}`)
    }
    refresh()
  }

  // ---- calibration ---------------------------------------------------------------

  function acceptCalibration(hz: number, confidence: number): void {
    const note = calibratingNote
    if (note === null) return
    if (confidence < 0.6) {
      showMessage(`Not clear — strike note ${note} again`)
      refresh()
      return
    }
    // Guard against striking the wrong field: if this pitch is already
    // calibrated to another note, ask again rather than overwrite.
    for (let other = 1; other <= 9; other++) {
      const existing = profile[other]
      if (other !== note && existing && centsBetween(hz, existing) < 45) {
        showMessage(`That sounded like note ${other} — strike ${note}`)
        refresh()
        return
      }
    }
    profile[note] = Math.round(hz * 10) / 10
    lastMatchedNote = note
    saveStored()
    advanceCalibration(`✓ Note ${note} = ${Math.round(hz)} Hz`)
  }

  function advanceCalibration(noteMessage: string): void {
    calibrationQueue.shift()
    if (calibrationQueue.length === 0) {
      calibratingNote = null
      status = "stopped"
      stopMic()
      showMessage(
        calibratedCount(profile) === 9
          ? "All 9 notes calibrated — press Start"
          : noteMessage,
        true,
      )
    } else {
      calibratingNote = calibrationQueue[0]
      showMessage(noteMessage)
    }
    refresh()
  }

  function startCalibration(note?: number): void {
    error = ""
    if (note !== undefined && note >= 1 && note <= 9) {
      calibrationQueue = [note]
    } else {
      const missing: number[] = []
      for (let n = 1; n <= 9; n++) if (!profile[n]) missing.push(n)
      calibrationQueue = missing.length ? missing : [1, 2, 3, 4, 5, 6, 7, 8, 9]
    }
    calibratingNote = calibrationQueue[0]
    status = "calibrating"
    showMessage("", true)
    startMic()
    refresh()
  }

  function cancelCalibration(): void {
    calibrationQueue = []
    calibratingNote = null
    if (status === "calibrating") status = "stopped"
    stopMic()
    showMessage("Calibration cancelled")
    refresh()
  }

  // ---- play control ----------------------------------------------------------------

  function startListening(): void {
    error = ""
    if (player.finished) {
      player = newPlayer()
    }
    if (settings.manualMode) {
      status = "manual"
      showMessage("Manual mode — bezel steps notes")
      refresh()
      return
    }
    if (calibratedCount(profile) < 9) {
      status = "stopped"
      showMessage("Calibrate notes 1–9 first (or manual mode)", true)
      refresh()
      return
    }
    status = "listening"
    showMessage("")
    startMic()
    refresh()
  }

  function stopListening(): void {
    if (status === "calibrating") {
      cancelCalibration()
      return
    }
    stopMic()
    if (status !== "complete") status = "stopped"
  }

  function toggle(): void {
    if (status === "listening" || status === "manual" || status === "calibrating") {
      stopListening()
      showMessage("Paused")
      refresh()
    } else {
      startListening()
    }
  }

  function restart(): void {
    player = newPlayer()
    if (status === "complete") status = "stopped"
    showMessage("Back to the start")
    refresh()
  }

  function selectPiece(id: string): void {
    pieceId = findPiece(id).id
    player = newPlayer()
    if (status === "complete") status = "stopped"
    saveStored()
    showMessage(piece().title)
    refresh()
  }

  function stepPiece(delta: 1 | -1): void {
    selectPiece(PIECES[stepPieceIndex(pieceId, delta)].id)
  }

  function advanceManual(): void {
    const result = manualAdvance(player, notes(), settings.loop)
    if (result === "finished") {
      status = "complete"
      stopMic()
      showMessage("♪ Finished — well played", true)
    } else if (result === "looped") {
      showMessage(`Loop ${player.loops + 1} — keep going`)
    } else {
      showMessage("")
    }
    refresh()
  }

  // ---- watch bridge (bezel + button, via phone notifications) ----------------------

  session.phone.notifications.on((data) => {
    const command = matchWatchCommand(data.title ?? "", data.content ?? "")
    if (!command) return
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) return
    if (data.notificationId) {
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (now - lastWatchCommandAt < WATCH_DEBOUNCE_MS) return
    lastWatchCommandAt = now
    watchCount += 1
    lastWatchCommand = command

    if (command === "toggle") {
      toggle()
    } else if (command === "ai") {
      restart()
    } else if (command === "top") {
      restart()
    } else if (status === "complete" && settings.manualMode && command === "prev") {
      stepBack(player)
      status = "manual"
      refresh()
    } else if (status === "manual") {
      // In manual mode the bezel steps through the notes.
      if (command === "next") advanceManual()
      else {
        stepBack(player)
        refresh()
      }
    } else if (status === "calibrating") {
      showMessage("Calibrating — strike the note shown")
      refresh()
    } else {
      stepPiece(command === "next" ? 1 : -1)
    }
  })

  // ---- glasses input (diagnostic only; never relied on) ------------------------------

  session.input.onTouch((data) => {
    lastInput = data.kind
    pushState()
  })

  session.input.onButtonPress((data) => {
    lastInput = data.pressType === "long" ? "button_long" : "button_short"
    pushState()
  })

  // ---- phone UI commands ---------------------------------------------------------------

  ui.onOpen(() => pushState())
  ui.on("request-state", () => pushState())
  ui.on("start", () => startListening())
  ui.on("stop", () => {
    stopListening()
    showMessage("Paused")
    refresh()
  })
  ui.on("restart", () => restart())
  ui.on("select-piece", (data) => selectPiece(data.pieceId))
  ui.on("next-note", () => advanceManual())
  ui.on("prev-note", () => {
    stepBack(player)
    if (status === "complete") status = settings.manualMode ? "manual" : "stopped"
    refresh()
  })
  ui.on("start-calibration", (data) => startCalibration(data.note))
  ui.on("skip-calibration-note", () => {
    if (status === "calibrating") advanceCalibration("Skipped")
  })
  ui.on("cancel-calibration", () => cancelCalibration())
  ui.on("set-note-frequency", (data) => {
    if (data.note < 1 || data.note > 9) return
    profile[data.note] =
      data.hz !== null && data.hz >= 50 && data.hz <= 2000
        ? Math.round(data.hz * 10) / 10
        : null
    saveStored()
    refresh()
  })
  ui.on("clear-calibration", () => {
    profile = emptyProfile()
    saveStored()
    showMessage("Calibration cleared")
    refresh()
  })
  ui.on("update-settings", (data) => {
    settings = {...settings, ...data}
    if (settings.centreLabel.trim() === "") settings.centreLabel = "ding"
    settings.centreLabel = settings.centreLabel.trim().slice(0, 12)
    detector.sensitivity = settings.sensitivity
    if (settings.manualMode && status === "listening") {
      stopMic()
      status = "manual"
    }
    if (!settings.manualMode && status === "manual") {
      status = "stopped"
    }
    saveStored()
    refresh()
  })

  void loadStored()
  refresh()
})
