/**
 * Karaoke Lens — background JSContext entry point.
 *
 * Search a song on the phone, tap Start as the music starts, and the
 * current lyric line shows prominent on the lens with the next line
 * below, advancing by synced timestamps. Galaxy Watch bezel nudges
 * the line forward/back (and briefly holds auto-advance); TOP
 * restarts. Phone UI has play/pause/restart, a sync-offset adjuster,
 * recent songs, and a paste-your-own-lyrics fallback.
 *
 * Privacy (v1.0.2): recent songs and search results are memory-only
 * and auto-delete on a rolling 10 minutes (each recent 10 minutes
 * after it was loaded; results 10 minutes after the search). Any
 * recents an old version saved are purged on load, never restored.
 * The current song's lyrics are not history and stay loaded; the
 * pace setting persists and the sync offset is kept as before.
 *
 * Lyrics are fetched at runtime from LRCLIB (lrclib.net — free,
 * keyless, community lyrics database) for personal use; no lyrics
 * are bundled in this app or its source. If only plain (unsynced)
 * lyrics exist, lines auto-scroll at an adjustable pace.
 *
 * Watch button (same G1 Bezel notification bridge): a tap posts
 * G1_TOGGLE = play/pause the lyrics timer (same as phone Start/Pause);
 * a long press posts G1_AI = restart the song from the top. Only the
 * open miniapp receives these; dedupe/debounce are shared with the
 * bezel nudge. With no song loaded both show "Pick a song on phone".
 *
 * Background JSContext lessons applied: no URLSearchParams (query
 * strings built by hand), explicit User-Agent on fetches, timeouts
 * on every request, and search state always recovers on error.
 * Temple taps are diagnostic only — Mentra does not deliver them
 * reliably on the G1, and no tap instructions show on the lens.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {
  AppState,
  Channels,
  LyricLine,
  RecentSong,
  SearchResult,
  SongInfo,
} from "../shared/channels"

const LRCLIB = "https://lrclib.net/api"
const USER_AGENT = "KaraokeLens/1.0.2 (Mentra G1 miniapp; personal use)"
const LENS_WIDTH = 46
const TICK_MS = 250
/** Bezel nudge holds auto-advance this long (position frozen). */
const BEZEL_HOLD_MS = 4000
const WATCH_DEBOUNCE_MS = 250
const DEFAULT_PACE_SEC = 4
const MIN_PACE_SEC = 2
const MAX_PACE_SEC = 10
const MAX_OFFSET_SEC = 15
const FETCH_TIMEOUT_MS = 15_000
const MAX_RESULTS = 12
const MAX_RECENTS = 10
/** Recents/search results auto-delete this long after being added. */
const RECENT_TTL_MS = 10 * 60_000
const NEXT_GESTURES = new Set(["swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])
const STORAGE_KEYS = {
  // Legacy key from versions that persisted recents. Only ever
  // overwritten with "" now: recents are memory-only.
  legacyRecents: "recentSongs",
  paceSec: "paceSec",
} as const

function wrapText(text: string, width: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split("\n")) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      out.push("")
      continue
    }
    let line = ""
    for (const word of words) {
      if (line.length === 0) line = word
      else if (line.length + 1 + word.length <= width) line += " " + word
      else {
        out.push(line)
        line = word
      }
      while (line.length > width) {
        out.push(line.slice(0, width))
        line = line.slice(width)
      }
    }
    if (line) out.push(line)
  }
  return out
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** Parse LRC synced lyrics: "[mm:ss.xx] text" lines. */
function parseSyncedLyrics(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of lrc.split("\n")) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)]
    if (stamps.length === 0) continue
    const text = raw.replace(/\[[^\]]*\]/g, "").trim()
    for (const m of stamps) {
      const frac = m[3] ? Number(`0.${m[3].padEnd(3, "0").slice(0, 3)}`) : 0
      lines.push({t: Number(m[1]) * 60 + Number(m[2]) + frac, text})
    }
  }
  lines.sort((a, b) => a.t - b.t)
  return lines
}

function plainToLines(text: string, paceSec: number): LyricLine[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((text, i) => ({t: i * paceSec, text}))
}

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

interface LrclibTrack {
  id?: number
  trackName?: string
  artistName?: string
  albumName?: string
  duration?: number
  instrumental?: boolean
  plainLyrics?: string | null
  syncedLyrics?: string | null
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>
  let searching = false
  let loadingSong = false
  let results: SearchResult[] = []
  let song: SongInfo | null = null
  let lines: LyricLine[] = []
  let playing = false
  let finished = false
  let currentLine = -1
  /** Song position (seconds) at baseWallTime; frozen while paused/held. */
  let basePos = 0
  let baseWallTime = Date.now()
  let offsetSec = 0
  let paceSec = DEFAULT_PACE_SEC
  let holdUntil = 0
  let tickTimer: ReturnType<typeof setInterval> | null = null
  let recents: RecentSong[] = []
  let resultsAt: number | null = null
  let recentsTimer: ReturnType<typeof setTimeout> | null = null
  let error = ""
  let notice = ""
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  /** Brief lens note (e.g. "Pick a song on phone"), then lyrics return. */
  let lensNote = ""
  let lensNoteTimer: ReturnType<typeof setTimeout> | null = null
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let searchToken = 0

  function positionSec(): number {
    if (!playing) return basePos
    const now = Date.now()
    if (now < holdUntil) return basePos
    const since = Math.max(baseWallTime, holdUntil)
    return basePos + (now - since) / 1000
  }

  /** Rolling auto-delete: drop recents older than 10 minutes and
   *  search results older than 10 minutes, then arm a timer for the
   *  next expiry. Current song/lyrics are never touched. */
  function pruneRecents(): void {
    const now = Date.now()
    const before = recents.length
    recents = recents.filter((r) => now - r.addedAt < RECENT_TTL_MS)
    let changed = recents.length !== before
    if (resultsAt !== null && now - resultsAt >= RECENT_TTL_MS) {
      results = []
      resultsAt = null
      changed = true
    }
    if (recentsTimer !== null) clearTimeout(recentsTimer)
    recentsTimer = null
    const expiries = [
      ...recents.map((r) => r.addedAt + RECENT_TTL_MS),
      ...(resultsAt !== null ? [resultsAt + RECENT_TTL_MS] : []),
    ]
    if (expiries.length > 0) {
      const next = Math.min(...expiries)
      recentsTimer = setTimeout(() => {
        recentsTimer = null
        pruneRecents()
        pushState()
      }, Math.max(0, next - now))
    }
    if (changed) pushState()
  }

  function snapshot(): AppState {
    return {
      searching,
      loadingSong,
      results,
      song,
      lines,
      playing,
      finished,
      currentLine,
      positionSec: Math.round(positionSec() * 10) / 10,
      offsetSec,
      paceSec,
      recents,
      error,
      notice,
      lastInput,
      lastInputAt,
      lastWatchCommand,
      lastWatchAt,
      watchCount,
      watchNote,
      hasNotificationPermission: session.phone.notifications.hasPermission,
    }
  }

  function pushState(): void {
    ui.send("state", snapshot())
  }

  // ---- lens rendering ---------------------------------------------------

  function canvas(): {w: number; h: number} {
    const d = session.capabilities?.display
    return {w: d?.width ?? 576, h: d?.height ?? 288}
  }

  function renderLens(title: string, body: string): void {
    const {w, h} = canvas()
    const titleH = Math.round(h * 0.18)
    void session.display.render([
      {type: "text", id: "title", box: {x: 0, y: 0, w, h: titleH}, text: title},
      {
        type: "text",
        id: "body",
        box: {x: 0, y: titleH, w, h: h - titleH},
        text: body,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function lineText(index: number): string {
    const line = lines[index]
    if (!line) return ""
    return line.text.length > 0 ? line.text : "♪ ♪ ♪"
  }

  function clearLensNote(): void {
    lensNote = ""
    if (lensNoteTimer !== null) {
      clearTimeout(lensNoteTimer)
      lensNoteTimer = null
    }
  }

  function showLensNote(text: string): void {
    lensNote = text
    if (lensNoteTimer !== null) clearTimeout(lensNoteTimer)
    lensNoteTimer = setTimeout(() => {
      lensNoteTimer = null
      lensNote = ""
      renderLensNow()
    }, 2500)
    renderLensNow()
  }

  /**
   * Lens: song header (with ▶ playing / ❚❚ paused), current line
   * prominent (up to 3 wrapped lines), next line below as context.
   * No tap instructions.
   */
  function renderLensNow(): void {
    if (lensNote) {
      renderLens("Karaoke Lens", lensNote)
      return
    }
    if (error && !song) {
      renderLens("Karaoke Lens", error)
      return
    }
    if (!song) {
      renderLens(
        "Karaoke Lens",
        searching || loadingSong ? "Searching…" : "♪ Pick a song on your phone",
      )
      return
    }
    const header = `♪ ${song.title} — ${song.artist}${finished ? "" : playing ? " ▶" : " ❚❚ paused"}`
    if (finished) {
      renderLens(header, "♪ The end — encore?\nPick another song on your phone.")
      return
    }
    if (currentLine < 0) {
      const first = lines.length > 0 ? lineText(0) : ""
      const firstWrapped = wrapText(first, LENS_WIDTH).slice(0, 2)
      renderLens(
        header,
        [playing ? "♪ intro…" : "♪ ready", "", ...firstWrapped].join(
          "\n",
        ),
      )
      return
    }
    const current = wrapText(`▶ ${lineText(currentLine)}`, LENS_WIDTH).slice(0, 3)
    const nextIndex = currentLine + 1
    const body = [...current]
    if (nextIndex < lines.length) {
      const next = wrapText(lineText(nextIndex), LENS_WIDTH)
      body.push("")
      body.push(...next.slice(0, Math.max(0, 5 - body.length)))
    }
    renderLens(header, body.slice(0, 5).join("\n"))
  }

  // ---- playback engine ----------------------------------------------------

  function lineAtPosition(pos: number): number {
    const lyricTime = pos + offsetSec
    let index = -1
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].t <= lyricTime) index = i
      else break
    }
    return index
  }

  function stopTicking(): void {
    if (tickTimer !== null) {
      clearInterval(tickTimer)
      tickTimer = null
    }
  }

  function tick(): void {
    if (!playing || !song) return
    const pos = positionSec()
    const duration = song.durationSec > 0 ? song.durationSec : (lines[lines.length - 1]?.t ?? 0) + 8
    if (pos >= duration + 2) {
      finishSong()
      return
    }
    const index = lineAtPosition(pos)
    if (index !== currentLine) {
      currentLine = index
      renderLensNow()
    }
    pushState()
  }

  function startTicking(): void {
    stopTicking()
    tickTimer = setInterval(tick, TICK_MS)
  }

  function play(): void {
    if (!song || lines.length === 0) return
    clearLensNote()
    if (finished) restart()
    playing = true
    finished = false
    baseWallTime = Date.now()
    holdUntil = 0
    currentLine = lineAtPosition(basePos)
    startTicking()
    pushState()
    renderLensNow()
  }

  function pause(): void {
    if (!playing) return
    clearLensNote()
    basePos = positionSec()
    playing = false
    holdUntil = 0
    stopTicking()
    pushState()
    renderLensNow()
  }

  function restart(): void {
    clearLensNote()
    basePos = 0
    baseWallTime = Date.now()
    holdUntil = 0
    finished = false
    currentLine = -1
    if (playing) startTicking()
    pushState()
    renderLensNow()
  }

  function finishSong(): void {
    playing = false
    finished = true
    stopTicking()
    pushState()
    renderLensNow()
  }

  /** Jump to a line, freezing auto-advance briefly (bezel nudge). */
  function jumpToLine(index: number, holdMs: number): void {
    if (!song || lines.length === 0) return
    const clamped = Math.min(Math.max(index, 0), lines.length - 1)
    currentLine = clamped
    finished = false
    basePos = Math.max(0, lines[clamped].t - offsetSec)
    baseWallTime = Date.now()
    holdUntil = holdMs > 0 ? Date.now() + holdMs : 0
    pushState()
    renderLensNow()
  }

  function nudgeLine(delta: number): void {
    if (!song || lines.length === 0) return
    const target = currentLine < 0 ? (delta > 0 ? 0 : 0) : currentLine + delta
    jumpToLine(target, playing ? BEZEL_HOLD_MS : 0)
  }

  // ---- LRCLIB -------------------------------------------------------------

  async function fetchJson(url: string): Promise<unknown> {
    const request = fetch(url, {headers: {"User-Agent": USER_AGENT, Accept: "application/json"}})
    const response = await Promise.race([
      request,
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error("timeout")), FETCH_TIMEOUT_MS),
      ),
    ])
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return JSON.parse(await response.text()) as unknown
  }

  async function search(songQuery: string, artistQuery: string): Promise<void> {
    const token = ++searchToken
    searching = true
    error = ""
    notice = ""
    pushState()
    renderLensNow()
    try {
      const params: string[] = []
      if (songQuery && artistQuery) {
        params.push(`track_name=${encodeURIComponent(songQuery)}`)
        params.push(`artist_name=${encodeURIComponent(artistQuery)}`)
      } else {
        params.push(`q=${encodeURIComponent(songQuery || artistQuery)}`)
      }
      const data = await fetchJson(`${LRCLIB}/search?${params.join("&")}`)
      if (token !== searchToken) return
      const tracks = Array.isArray(data) ? (data as LrclibTrack[]) : []
      results = tracks
        .filter((t) => typeof t.id === "number")
        .map((t) => ({
          id: t.id as number,
          trackName: t.trackName ?? "Unknown",
          artistName: t.artistName ?? "Unknown artist",
          albumName: t.albumName ?? "",
          durationSec: Math.round(t.duration ?? 0),
          synced: Boolean(t.syncedLyrics),
          instrumental: Boolean(t.instrumental),
        }))
        // Synced lyrics first — that's the karaoke experience.
        .sort((a, b) => Number(b.synced) - Number(a.synced))
        .slice(0, MAX_RESULTS)
      resultsAt = results.length > 0 ? Date.now() : null
      pruneRecents()
      if (results.length === 0) {
        notice = "No lyrics found for that search. Try song + artist, or paste lyrics below."
      }
    } catch (err) {
      if (token !== searchToken) return
      error =
        err instanceof Error && err.message === "timeout"
          ? "Lyrics search timed out. Check the phone's internet and try again."
          : `Lyrics search failed (${err instanceof Error ? err.message : "network error"}). Try again, or paste lyrics below.`
    } finally {
      if (token === searchToken) {
        searching = false
        pushState()
        renderLensNow()
      }
    }
  }

  function loadTrack(track: LrclibTrack): void {
    clearLensNote()
    const syncedLines = track.syncedLyrics ? parseSyncedLyrics(track.syncedLyrics) : []
    const plain = track.plainLyrics ?? ""
    if (syncedLines.length > 0) {
      lines = syncedLines
      song = {
        title: track.trackName ?? "Unknown",
        artist: track.artistName ?? "Unknown artist",
        album: track.albumName ?? "",
        durationSec: Math.round(track.duration ?? 0),
        source: "lrclib",
        synced: true,
      }
      notice = "Synced lyrics loaded. Tap Start as the music starts."
    } else if (plain.trim()) {
      lines = plainToLines(plain, paceSec)
      song = {
        title: track.trackName ?? "Unknown",
        artist: track.artistName ?? "Unknown artist",
        album: track.albumName ?? "",
        durationSec: Math.round(track.duration ?? 0),
        source: "lrclib",
        synced: false,
      }
      notice = `No synced lyrics for this one — auto-scrolling every ${paceSec}s. Adjust the pace below, bezel to nudge.`
    } else {
      error = track.instrumental
        ? "That track is marked instrumental — no lyrics to sing."
        : "No lyrics stored for that track. Try another result, or paste lyrics below."
      pushState()
      renderLensNow()
      return
    }
    error = ""
    playing = false
    finished = false
    currentLine = -1
    basePos = 0
    holdUntil = 0
    stopTicking()
    if (typeof track.id === "number") {
      recents = [
        {
          id: track.id, title: song.title, artist: song.artist,
          album: song.album, addedAt: Date.now(),
        },
        ...recents.filter((r) => r.id !== track.id),
      ].slice(0, MAX_RECENTS)
      pruneRecents()
    }
    pushState()
    renderLensNow()
  }

  async function loadResult(id: number): Promise<void> {
    loadingSong = true
    error = ""
    notice = ""
    pushState()
    renderLensNow()
    try {
      const data = await fetchJson(`${LRCLIB}/get/${id}`)
      loadTrack(data as LrclibTrack)
    } catch (err) {
      error =
        err instanceof Error && err.message === "timeout"
          ? "Loading lyrics timed out. Try again."
          : `Could not load those lyrics (${err instanceof Error ? err.message : "network error"}).`
    } finally {
      loadingSong = false
      pushState()
      renderLensNow()
    }
  }

  function loadPasted(title: string, text: string): void {
    clearLensNote()
    const pasted = plainToLines(text, paceSec)
    if (pasted.length === 0) {
      error = "Paste some lyrics first — one line per row."
      pushState()
      return
    }
    lines = pasted
    song = {
      title: title.trim() || "Pasted lyrics",
      artist: "you",
      album: "",
      durationSec: 0,
      source: "pasted",
      synced: false,
    }
    error = ""
    notice = `Pasted lyrics loaded — auto-scrolling every ${paceSec}s. Tap Start as the music starts.`
    playing = false
    finished = false
    currentLine = -1
    basePos = 0
    holdUntil = 0
    stopTicking()
    pushState()
    renderLensNow()
  }

  // ---- persistence --------------------------------------------------------

  /** Recents are memory-only; purge anything an old version saved. */
  async function purgeLegacyRecents(): Promise<void> {
    try {
      await session.storage.setMultiple({[STORAGE_KEYS.legacyRecents]: ""})
    } catch {
      // best-effort
    }
  }

  async function hydrate(): Promise<void> {
    try {
      const stored = await session.storage.getAll()
      const storedPace = Number(stored[STORAGE_KEYS.paceSec])
      if (storedPace >= MIN_PACE_SEC && storedPace <= MAX_PACE_SEC) paceSec = storedPace
      // Recents are NOT restored — memory-only now (see header).
    } catch {
      // start clean
    }
    void purgeLegacyRecents()
    pushState()
    renderLensNow()
  }

  // ---- bezel / glasses input ----------------------------------------------

  function applyWatchCommand(command: WatchCommand): void {
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    if (!song || lines.length === 0) {
      watchNote = "no song loaded"
      if (command === "toggle" || command === "ai") {
        showLensNote("Pick a song on phone")
      }
      pushState()
      return
    }
    if (command === "toggle") {
      // Watch button tap: play/pause, same as phone Start/Pause
      // (play() restarts first if the song had finished).
      if (playing) {
        pause()
        watchNote = "paused"
      } else {
        const wasFinished = finished
        play()
        watchNote = wasFinished ? "restarted and playing" : "playing"
      }
      pushState()
      return
    }
    if (command === "ai") {
      // Watch button long press: restart from the top. Playing state is
      // kept — a playing song keeps playing, a paused one stays paused
      // at the top ready to start.
      restart()
      watchNote = playing ? "restarted from top (playing)" : "restarted from top (paused)"
      pushState()
      return
    }
    if (command === "top") {
      restart()
      watchNote = "restarted"
    } else {
      nudgeLine(command === "next" ? 1 : -1)
      watchNote = `line ${currentLine + 1}/${lines.length}`
    }
    pushState()
  }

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
    applyWatchCommand(command)
  })

  function recordInput(kind: string): void {
    lastInput = kind
    lastInputAt = Date.now()
  }

  session.input.onTouch((data) => {
    recordInput(data.kind)
    if (NEXT_GESTURES.has(data.kind)) nudgeLine(1)
    else if (PREV_GESTURES.has(data.kind)) nudgeLine(-1)
    else pushState()
  })

  session.input.onButtonPress((data) => {
    recordInput(data.pressType === "long" ? "button_long" : "button_short")
    pushState()
  })

  // ---- phone UI commands ----------------------------------------------------

  ui.onOpen(() => {
    pruneRecents()
    pushState()
  })
  ui.on("request-state", () => {
    pruneRecents()
    pushState()
  })
  ui.on("search", ({song: songQuery, artist}) => {
    const s = songQuery.trim()
    const a = artist.trim()
    if (!s && !a) return
    void search(s, a)
  })
  ui.on("load-result", ({id}) => void loadResult(id))
  ui.on("load-pasted", ({title, text}) => loadPasted(title, text))
  ui.on("play", () => play())
  ui.on("pause", () => pause())
  ui.on("restart", () => restart())
  ui.on("next-line", () => nudgeLine(1))
  ui.on("prev-line", () => nudgeLine(-1))
  ui.on("nudge-offset", ({deltaSec}) => {
    offsetSec = Math.min(MAX_OFFSET_SEC, Math.max(-MAX_OFFSET_SEC, offsetSec + deltaSec))
    offsetSec = Math.round(offsetSec * 10) / 10
    if (playing) currentLine = lineAtPosition(positionSec())
    pushState()
    renderLensNow()
  })
  ui.on("set-pace", ({paceSec: newPace}) => {
    if (newPace < MIN_PACE_SEC || newPace > MAX_PACE_SEC) return
    paceSec = newPace
    void session.storage
      .setMultiple({
        [STORAGE_KEYS.paceSec]: String(paceSec),
        [STORAGE_KEYS.legacyRecents]: "",
      })
      .catch(() => undefined)
    if (song && !song.synced && lines.length > 0) {
      const keepLine = Math.max(currentLine, 0)
      lines = lines.map((l, i) => ({t: i * paceSec, text: l.text}))
      basePos = Math.max(0, keepLine * paceSec - offsetSec)
      baseWallTime = Date.now()
      holdUntil = 0
    }
    pushState()
    renderLensNow()
  })
  ui.on("clear-recents", () => {
    recents = []
    pruneRecents()
    void purgeLegacyRecents()
    pushState()
  })

  await hydrate()
})
