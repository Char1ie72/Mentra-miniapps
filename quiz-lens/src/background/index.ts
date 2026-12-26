/**
 * Quiz Lens — background JSContext entry point.
 *
 * Listens (only after an explicit Start on the phone or a Galaxy
 * Watch button tap) to quiz questions face to face or on TV, and
 * puts the answer on the G1 lens as fast as possible. Speed design:
 * interim transcripts are watched and a likely-complete question
 * (explicit "?" or a full A-D option set) fires immediately without
 * waiting for a pause; otherwise a short pause (default 700ms)
 * after question-like speech fires. "● Thinking…" shows on the lens
 * the instant a question is detected. The same question is never
 * answered twice (dedupe by normalised key), but the same question
 * with options added later, or any newer question, supersedes a
 * pending request — stale replies are dropped, never queued.
 * Watch long press (G1_AI) is "Answer now" from the latest heard
 * words; it never starts listening. Bezel pages only if a long
 * answer spills past one 5-line page. TV speech counts; there is
 * no speaker gating.
 *
 * Gemini: fastest free-tier model the sibling apps use, minimal
 * prompt, 60-token output cap, low temperature, no web grounding
 * (not free-tier). Best-effort answer always — uncertainty is a
 * "~ likely" / "~ guess" marker, never silence. 8s timeout with a
 * visible retry state; a 429 backs off ~30s. Last latency
 * (question detected -> answer shown) is in phone diagnostics.
 *
 * Privacy (Charlie's standing preference — nothing saved): heard
 * words, questions and answers live only in background memory,
 * auto-delete after the retention setting (default 10 minutes;
 * 2 minutes / don't-keep options), and are cleared on Stop. Only
 * the detected question (plus options heard) is sent to Google's
 * Gemini API per answer, using his own free key pasted only into
 * phone Settings and stored in session.storage — never bundled,
 * never sent back to the UI. Nothing is sent while paused.
 *
 * Galaxy Watch: G1 Bezel phone companion posts silent notifications
 * titled G1_TOGGLE (tap = start/pause), G1_AI (long press = Answer
 * now) and G1_SCROLL_DOWN/UP/TOP (bezel paging). Only those command
 * titles are acted on; other notifications are ignored and never
 * stored. Deduped and debounced ~250ms like the sibling apps.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AnswerCard, AppState, Channels, LensDensity} from "../shared/channels"
import {
  answerLensPages,
  buildPrompt,
  countWords,
  extractQuestion,
  normaliseSpeech,
  parseAnswer,
  pruneByRetention,
  thinkingLensText,
  type QuestionCandidate,
} from "../shared/quiz"

interface TranscriptLine {
  at: number
  text: string
}

const DEFAULT_MODEL = "gemini-3.5-flash-lite"
const DENSITY_WIDTHS: Record<LensDensity, number> = {
  comfortable: 38,
  dense: 46,
  maximum: 52,
}
const DEFAULT_DENSITY: LensDensity = "dense"
const DEFAULT_RETENTION_MIN = 10
const ALLOWED_RETENTION_MIN = [0, 2, 10]
const DEFAULT_ANSWER_HOLD_SEC = 20
const ALLOWED_ANSWER_HOLD = [10, 20, 30, 60]
const DEFAULT_PAUSE_MS = 700
const ALLOWED_PAUSE_MS = [500, 700, 1000]
/** Only speech this recent is searched for a question. */
const CONTEXT_WINDOW_MS = 45_000
/** Words of recent speech searched for the latest question. */
const CONTEXT_WORDS = 80
/** Short timeout: a slow answer is a missed answer. */
const REQUEST_TIMEOUT_MS = 8_000
/** Minimum gap between automatic fires (dedupe does most of this). */
const MIN_FIRE_GAP_MS = 800
/** After a 429, no requests until this long has passed. */
const RATE_LIMIT_BACKOFF_MS = 30_000
const BEZEL_DEBOUNCE_MS = 250
const NEXT_GESTURES = new Set(["swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])
const STORAGE_KEYS = {
  apiKey: "geminiApiKey",
  model: "geminiModel",
  retentionMin: "transcriptRetentionMin",
  answerHoldSec: "answerHoldSec",
  pauseMs: "pauseMs",
  lensDensity: "lensDensity",
  legacyTranscript: "lastTranscript",
  legacyCards: "lastCards",
  legacyHeardWords: "heardWords",
  legacyHistory: "history",
} as const

type BezelCommand = "next" | "prev" | "top"
type WatchCommand = "G1_TOGGLE" | "G1_AI"

function matchBezelCommand(title: string, content: string): BezelCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

function matchWatchCommand(title: string, content: string): WatchCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_TOGGLE")) return "G1_TOGGLE"
  if (haystack.includes("G1_AI")) return "G1_AI"
  return null
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>
  let listening = false
  let paused = false
  let thinking = false
  let lines: TranscriptLine[] = []
  let interim = ""
  let answers: AnswerCard[] = []
  let currentAnswerId: number | null = null
  let answerOnLens = false
  let answerPages: string[] = []
  let page = 0
  let error = ""
  let notice = ""
  let apiKey = ""
  let model = DEFAULT_MODEL
  let retentionMin = DEFAULT_RETENTION_MIN
  let answerHoldSec = DEFAULT_ANSWER_HOLD_SEC
  let pauseMs = DEFAULT_PAUSE_MS
  let lensDensity: LensDensity = DEFAULT_DENSITY
  let pauseTimer: ReturnType<typeof setTimeout> | null = null
  let answerTimer: ReturnType<typeof setTimeout> | null = null
  let requestCount = 0
  let requestSeq = 0
  let listeningSession = 0
  let lastFireAt = 0
  let lastFiredKey = ""
  let rateLimitUntil = 0
  let lastDecision = "Not started yet"
  let lastDecisionAt: number | null = null
  let lastHeardText = ""
  let lastHeardAt: number | null = null
  let lastQuestion = ""
  let lastAnswer = ""
  let lastLatencyMs: number | null = null
  let lastError = ""
  let startedAt: number | null = null
  let nextAnswerId = 1
  let unsubscribeTranscription: (() => void) | null = null
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastBezelCommand: BezelCommand | null = null
  let lastBezelAt: number | null = null
  let bezelCount = 0
  let bezelNote = ""
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  let lensFlash = ""
  let lensFlashTimer: ReturnType<typeof setTimeout> | null = null
  const seenNotificationIds = new Set<string>()
  let lastBezelCommandAt = 0
  let lastWatchCommandAt = 0
  /** Speech at/before this time has been answered (don't-keep prune). */
  let coveredBefore = 0

  // ---- helpers ----------------------------------------------------------

  function lensWidth(): number {
    return DENSITY_WIDTHS[lensDensity]
  }

  function currentAnswer(): AnswerCard | null {
    return answers.find((a) => a.id === currentAnswerId) ?? null
  }

  function decide(text: string): void {
    lastDecision = text
    lastDecisionAt = Date.now()
  }

  /** Memory-only retention for heard words and answers. */
  function pruneMemory(now = Date.now()): boolean {
    const beforeLines = lines.length
    const beforeAnswers = answers.length
    lines = pruneByRetention(lines, retentionMin, now, coveredBefore)
    if (retentionMin === 0) {
      answers = answerOnLens && currentAnswerId !== null
        ? answers.filter((a) => a.id === currentAnswerId)
        : []
    } else {
      answers = pruneByRetention(answers, retentionMin, now)
    }
    if (currentAnswerId !== null && !answers.some((a) => a.id === currentAnswerId)) {
      currentAnswerId = answers[0]?.id ?? null
      answerOnLens = false
      answerPages = []
      page = 0
    }
    if (lines.length === 0 && retentionMin === 0) {
      // Diagnostics follow the same auto-delete.
      if (now - (lastHeardAt ?? 0) > 2 * 60_000) lastHeardText = ""
    }
    return lines.length !== beforeLines || answers.length !== beforeAnswers
  }

  function recentSpeech(includeInterim: boolean): string {
    pruneMemory()
    const cutoff = Date.now() - CONTEXT_WINDOW_MS
    const recent = lines.filter((l) => l.at >= cutoff)
    const use = recent.length > 0 ? recent : lines.slice(-1)
    let text = use.map((l) => l.text).join(" ")
    if (includeInterim && interim.trim()) text = `${text} ${interim.trim()}`
    const words = normaliseSpeech(text).split(/\s+/).filter(Boolean)
    return words.slice(-CONTEXT_WORDS).join(" ")
  }

  function snapshot(): AppState {
    return {
      listening,
      paused,
      thinking,
      answers,
      currentAnswerId,
      answerOnLens,
      error,
      notice,
      hasKey: apiKey.length > 0,
      model,
      retentionMin,
      answerHoldSec,
      pauseMs,
      lensDensity,
      requestCount,
      lastDecision,
      lastDecisionAt,
      lastHeardText,
      lastHeardAt,
      lastQuestion,
      lastAnswer,
      lastLatencyMs,
      lastError,
      startedAt,
      page,
      pageCount: Math.max(answerPages.length, 1),
      lastInput,
      lastInputAt,
      lastBezelCommand,
      lastBezelAt,
      bezelCount,
      bezelNote,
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

  // ---- lens -------------------------------------------------------------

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

  function renderLensFull(text: string): void {
    const {w, h} = canvas()
    void session.display.render([
      {
        type: "text",
        id: "body",
        box: {x: 0, y: 0, w, h},
        text,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function renderStatusLens(): void {
    const header = `Quiz Lens · ${listening ? "listening" : "paused"}`
    if (lensFlash) {
      renderLens(header, lensFlash)
      return
    }
    if (thinking && listening) {
      renderLensFull(thinkingLensText(lastQuestion, lensWidth()))
      return
    }
    if (error) {
      renderLens(header, error)
      return
    }
    if (answerOnLens && answerPages.length > 0) {
      let text = answerPages[page] ?? ""
      if (answerPages.length > 1) {
        const indicator = ` ·${page + 1}/${answerPages.length}`
        const ls = text.split("\n")
        const last = ls[ls.length - 1] ?? ""
        if (last.length + indicator.length <= lensWidth()) {
          ls[ls.length - 1] = last + indicator
          text = ls.join("\n")
        }
      }
      renderLensFull(text)
      return
    }
    if (listening) {
      renderLens(
        header,
        apiKey
          ? "● listening for a question…"
          : "● listening\nNo Gemini key yet — add it in Quiz Lens Settings on your phone",
      )
    } else {
      renderLens(header, "○ paused")
    }
  }

  function showLensFlash(text: string): void {
    lensFlash = text
    if (lensFlashTimer !== null) clearTimeout(lensFlashTimer)
    lensFlashTimer = setTimeout(() => {
      lensFlashTimer = null
      lensFlash = ""
      renderStatusLens()
    }, 2000)
    renderStatusLens()
  }

  function clearLensFlash(): void {
    if (lensFlashTimer !== null) clearTimeout(lensFlashTimer)
    lensFlashTimer = null
    lensFlash = ""
  }

  // ---- answer on-lens window ---------------------------------------------

  function cancelAnswerTimer(): void {
    if (answerTimer !== null) {
      clearTimeout(answerTimer)
      answerTimer = null
    }
  }

  function armAnswerTimer(): void {
    cancelAnswerTimer()
    const perPageMs =
      answerPages.length > 1
        ? Math.min(8000, (answerHoldSec * 1000) / answerPages.length)
        : answerHoldSec * 1000
    answerTimer = setTimeout(() => {
      answerTimer = null
      if (!answerOnLens) return
      if (page < answerPages.length - 1) {
        page += 1
        pushState()
        renderStatusLens()
        armAnswerTimer()
      } else {
        hideAnswerFromLens()
        pushState()
        renderStatusLens()
      }
    }, perPageMs)
  }

  function showAnswerOnLens(card: AnswerCard): void {
    clearLensFlash()
    currentAnswerId = card.id
    answerPages = answerLensPages(
      {answer: card.answer, confidence: card.confidence},
      card.question,
      lensWidth(),
    )
    page = 0
    answerOnLens = true
    armAnswerTimer()
  }

  function hideAnswerFromLens(): void {
    cancelAnswerTimer()
    answerOnLens = false
    pruneMemory() // don't-keep: leaving the lens deletes it
  }

  function setPage(next: number): void {
    if (answerPages.length === 0) return
    page = Math.min(Math.max(next, 0), answerPages.length - 1)
    answerOnLens = true
    armAnswerTimer()
    pushState()
    renderStatusLens()
  }

  // ---- persistence (key + settings only) ----------------------------------

  async function purgeLegacyStorage(): Promise<void> {
    try {
      await session.storage.setMultiple({
        [STORAGE_KEYS.legacyTranscript]: "",
        [STORAGE_KEYS.legacyCards]: "",
        [STORAGE_KEYS.legacyHeardWords]: "",
        [STORAGE_KEYS.legacyHistory]: "",
      })
    } catch {
      // Best-effort.
    }
  }

  async function hydrate(): Promise<void> {
    try {
      const stored = await session.storage.getAll()
      apiKey = stored[STORAGE_KEYS.apiKey] ?? ""
      model = stored[STORAGE_KEYS.model] || DEFAULT_MODEL
      const r = Number(stored[STORAGE_KEYS.retentionMin])
      if (ALLOWED_RETENTION_MIN.includes(r)) retentionMin = r
      const hold = Number(stored[STORAGE_KEYS.answerHoldSec])
      if (ALLOWED_ANSWER_HOLD.includes(hold)) answerHoldSec = hold
      const p = Number(stored[STORAGE_KEYS.pauseMs])
      if (ALLOWED_PAUSE_MS.includes(p)) pauseMs = p
      const d = stored[STORAGE_KEYS.lensDensity]
      if (d === "comfortable" || d === "dense" || d === "maximum") lensDensity = d
    } catch {
      // First run: start clean.
    }
    lines = []
    answers = []
    currentAnswerId = null
    answerOnLens = false
    void purgeLegacyStorage()
    pushState()
    renderStatusLens()
  }

  // ---- listening ----------------------------------------------------------

  function startListening(resume = false): void {
    if (listening) return
    listening = true
    paused = false
    listeningSession += 1
    if (!resume) {
      lines = []
      coveredBefore = 0
      lastFiredKey = ""
      startedAt = Date.now()
    }
    interim = ""
    error = ""
    notice = ""
    hideAnswerFromLens()
    decide(
      apiKey
        ? resume
          ? "Resumed — listening for a question"
          : "Listening for a question"
        : "No Gemini key saved — paste it in Settings below",
    )
    unsubscribeTranscription = session.transcription.on((data) => {
      pruneMemory()
      const text = data.text.trim()
      if (!text) return
      lastHeardAt = Date.now()
      if (data.isFinal) {
        const last = lines[lines.length - 1]
        if (!last || last.text !== text) lines.push({at: Date.now(), text})
        interim = ""
        lastHeardText = recentSpeech(false).slice(-240)
        pushState()
        schedulePauseCheck()
      } else {
        interim = text
        lastHeardText = recentSpeech(true).slice(-240)
        // Speculative fire: interim already looks complete ("?" or
        // full A-D options) — answer now, don't wait for the pause.
        const candidate = extractQuestion(recentSpeech(true))
        if (candidate?.speculativeComplete) {
          void fireAnswer(candidate, false, "interim")
        }
        pushState()
      }
    })
    pushState()
    renderStatusLens()
  }

  function schedulePauseCheck(): void {
    if (pauseTimer) clearTimeout(pauseTimer)
    pauseTimer = setTimeout(() => {
      pauseTimer = null
      if (!listening) return
      const candidate = extractQuestion(recentSpeech(true))
      if (candidate) {
        void fireAnswer(candidate, false, "pause")
      } else {
        decide("Heard speech, no question detected — still listening")
        pushState()
      }
    }, pauseMs)
  }

  function pauseListening(): void {
    if (!listening) return
    listening = false
    paused = true
    listeningSession += 1
    requestSeq += 1 // discard any in-flight reply
    thinking = false
    if (pauseTimer) clearTimeout(pauseTimer)
    pauseTimer = null
    unsubscribeTranscription?.()
    unsubscribeTranscription = null
    interim = ""
    hideAnswerFromLens()
    void purgeLegacyStorage()
    pushState()
    renderStatusLens()
  }

  /** Full stop: heard words, questions and answers do not outlive it. */
  function stopListening(): void {
    if (!listening && !paused) return
    listening = false
    paused = false
    listeningSession += 1
    requestSeq += 1
    thinking = false
    if (pauseTimer) clearTimeout(pauseTimer)
    pauseTimer = null
    unsubscribeTranscription?.()
    unsubscribeTranscription = null
    lines = []
    interim = ""
    answers = []
    currentAnswerId = null
    lastHeardText = ""
    lastQuestion = ""
    lastAnswer = ""
    lastFiredKey = ""
    hideAnswerFromLens()
    void purgeLegacyStorage()
    decide("Stopped — heard words and answers cleared")
    pushState()
    renderStatusLens()
  }

  function clearAll(): void {
    stopListening()
    error = ""
    notice = ""
    requestCount = 0
    lastLatencyMs = null
    lastError = ""
    startedAt = null
    void purgeLegacyStorage()
    pushState()
    renderStatusLens()
  }

  // ---- answering ------------------------------------------------------------

  /**
   * Fire a Gemini answer request. A newer question supersedes any
   * pending one (sequence check drops stale replies). The same
   * question key is never answered twice unless forced.
   */
  async function fireAnswer(
    candidate: QuestionCandidate,
    force: boolean,
    via: "interim" | "pause" | "answer-now",
  ): Promise<void> {
    if (!listening) return
    const now = Date.now()
    if (!force && candidate.key === lastFiredKey) {
      decide("Same question already answered — not asking twice")
      return
    }
    if (!force && now - lastFireAt < MIN_FIRE_GAP_MS) return
    if (now < rateLimitUntil) {
      decide("Gemini rate limit — backing off briefly")
      if (force) {
        notice = "Gemini rate limit — backing off briefly, then answers resume by themselves."
        pushState()
      }
      return
    }
    if (!apiKey) {
      error =
        "No Gemini API key saved yet. Paste your free key in Settings in the phone app — listening continues, but no answers until then."
      decide("Question heard, but no Gemini key saved")
      pushState()
      renderStatusLens()
      return
    }

    const detectedAt = now
    const myRequest = ++requestSeq
    const sessionAtRequest = listeningSession
    lastFireAt = now
    lastFiredKey = candidate.key
    lastQuestion = candidate.text
    thinking = true
    error = ""
    notice = ""
    hideAnswerFromLens()
    clearLensFlash()
    decide(
      `Question detected (${via}${candidate.hasOptions ? `, ${candidate.optionCount} options` : ""}) — asking Gemini`,
    )
    pushState()
    renderStatusLens() // "● Thinking…" + question echo, instantly

    try {
      requestCount += 1
      const url =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent"
      const request = fetch(url, {
        method: "POST",
        headers: {"Content-Type": "application/json", "x-goog-api-key": apiKey},
        body: JSON.stringify({
          contents: [{parts: [{text: buildPrompt(candidate.text)}]}],
          generationConfig: {temperature: 0.1, maxOutputTokens: 60},
        }),
      })
      const response = await Promise.race([
        request,
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT_MS),
        ),
      ])
      const bodyText = await response.text()
      if (!response.ok) {
        const err = new Error(geminiErrorMessage(response.status, bodyText))
        ;(err as Error & {httpStatus?: number}).httpStatus = response.status
        throw err
      }
      const parsed: unknown = JSON.parse(bodyText)
      if (myRequest !== requestSeq || sessionAtRequest !== listeningSession || !listening) {
        return // superseded by a newer question, or stopped/paused
      }
      const text = extractGeminiText(parsed).trim()
      const answer = parseAnswer(text)
      const latencyMs = Date.now() - detectedAt
      lastLatencyMs = latencyMs
      lastAnswer = answer.answer
      coveredBefore = Date.now()
      const card: AnswerCard = {
        id: nextAnswerId++,
        at: Date.now(),
        question: candidate.text,
        answer: answer.answer,
        confidence: answer.confidence,
        latencyMs,
      }
      answers = [card, ...answers]
      showAnswerOnLens(card)
      pruneMemory()
      decide(`Answer shown in ${latencyMs}ms (${answer.confidence})`)
      void purgeLegacyStorage()
    } catch (err) {
      if (myRequest !== requestSeq || sessionAtRequest !== listeningSession) return
      const httpStatus = (err as {httpStatus?: number})?.httpStatus
      if (httpStatus === 429) rateLimitUntil = Date.now() + RATE_LIMIT_BACKOFF_MS
      // Allow a retry of this question after a failure.
      if (lastFiredKey === candidate.key) lastFiredKey = ""
      lastError =
        err instanceof Error && err.message === "timeout"
          ? "Gemini timed out (8s)"
          : err instanceof Error
            ? err.message
            : "Could not reach Gemini"
      error =
        err instanceof Error && err.message === "timeout"
          ? "Gemini took too long. Long-press the watch button (Answer now) to retry."
          : lastError
      decide(`Answer failed: ${lastError}`)
    } finally {
      if (myRequest === requestSeq) thinking = false
      pruneMemory()
      pushState()
      renderStatusLens()
    }
  }

  /** Answer now: latest question if there is one, else latest speech. */
  function answerNow(): string {
    if (!listening) {
      showLensFlash("○ Start listening first")
      return "not listening — Answer now does not start listening"
    }
    if (!apiKey) {
      showLensFlash("No Gemini key yet")
      return "no Gemini key"
    }
    const speech = recentSpeech(true)
    if (countWords(speech) < 2) {
      showLensFlash("● Listening\nNothing heard yet")
      decide("Answer now tapped, but nothing heard yet")
      pushState()
      return "nothing heard yet"
    }
    const candidate =
      extractQuestion(speech) ??
      ({
        text: speech.split(/\s+/).slice(-40).join(" "),
        key: `forced:${Date.now()}`,
        hasOptions: false,
        optionCount: 0,
        speculativeComplete: false,
      } satisfies QuestionCandidate)
    void fireAnswer(candidate, true, "answer-now")
    return "answer now"
  }

  function geminiErrorMessage(httpStatus: number, bodyText: string): string {
    let detail = ""
    try {
      const parsed = JSON.parse(bodyText) as {error?: {message?: string}}
      detail = parsed.error?.message ?? ""
    } catch {
      detail = bodyText.slice(0, 200)
    }
    if (httpStatus === 429) {
      return "Gemini free-tier limit reached for now (rate limit). Still listening — backing off briefly."
    }
    if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403) {
      return `Gemini rejected the request (${httpStatus}). Check your API key in Settings is correct and complete. Still listening. ${detail}`.trim()
    }
    if (httpStatus === 404) {
      return `Gemini could not find the model "${model}" (404). Check the model name in Settings — ${DEFAULT_MODEL} is the free default. Still listening.`
    }
    return `Gemini error ${httpStatus}. ${detail} Still listening.`.trim()
  }

  function extractGeminiText(parsed: unknown): string {
    if (typeof parsed !== "object" || parsed === null) return ""
    const candidates = (parsed as {candidates?: unknown}).candidates
    if (!Array.isArray(candidates) || candidates.length === 0) return ""
    const content = (candidates[0] as {content?: {parts?: unknown}})?.content
    const parts = content?.parts
    if (!Array.isArray(parts)) return ""
    return parts
      .map((p) =>
        typeof p === "object" && p !== null && typeof (p as {text?: unknown}).text === "string"
          ? (p as {text: string}).text
          : "",
      )
      .join("")
  }

  // Retention pruning tick.
  setInterval(() => {
    if (pruneMemory()) {
      pushState()
      renderStatusLens()
    }
  }, 5000)

  // ---- watch + bezel --------------------------------------------------------

  function toggleListening(): string {
    if (listening) {
      pauseListening()
      showLensFlash("○ Paused")
      return "paused (session kept)"
    }
    const resuming = paused
    startListening(resuming)
    showLensFlash(apiKey ? "● Listening" : "No Gemini key yet")
    return resuming ? "resumed listening" : "started listening"
  }

  function applyWatchCommand(command: WatchCommand): void {
    pruneMemory()
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    watchNote = command === "G1_TOGGLE" ? toggleListening() : answerNow()
    pushState()
  }

  function applyBezelCommand(command: BezelCommand): void {
    pruneMemory()
    bezelCount += 1
    lastBezelCommand = command
    lastBezelAt = Date.now()
    if (!answerOnLens || answerPages.length === 0) {
      bezelNote = "no answer on lens"
      pushState()
      return
    }
    const target = command === "next" ? page + 1 : command === "prev" ? page - 1 : 0
    setPage(target)
    bezelNote = `page ${page + 1}/${answerPages.length}`
    pushState()
  }

  session.phone.notifications.on((data) => {
    const title = data.title ?? ""
    const content = data.content ?? ""
    const watchCommand = matchWatchCommand(title, content)
    const command = watchCommand ? null : matchBezelCommand(title, content)
    if (!watchCommand && !command) return
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) return
    if (data.notificationId) {
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (watchCommand) {
      if (now - lastWatchCommandAt < BEZEL_DEBOUNCE_MS) return
      lastWatchCommandAt = now
      applyWatchCommand(watchCommand)
    } else if (command) {
      if (now - lastBezelCommandAt < BEZEL_DEBOUNCE_MS) return
      lastBezelCommandAt = now
      applyBezelCommand(command)
    }
  })

  // ---- glasses input (harmless; not delivered on Charlie's G1) ---------------

  session.input.onTouch((data) => {
    lastInput = data.kind
    lastInputAt = Date.now()
    if (data.kind === "single_tap") {
      if (answerOnLens && answerPages.length > 1 && page < answerPages.length - 1) {
        setPage(page + 1)
      } else if (listening) pauseListening()
      else startListening(paused)
    } else if (data.kind === "triple_tap") {
      answerNow()
    } else if (NEXT_GESTURES.has(data.kind)) {
      if (answerOnLens) setPage(page + 1)
    } else if (PREV_GESTURES.has(data.kind)) {
      if (answerOnLens) setPage(page - 1)
    }
    pushState()
  })

  session.input.onButtonPress((data) => {
    lastInput = data.pressType === "long" ? "button_long" : "button_short"
    lastInputAt = Date.now()
    if (data.pressType === "long") answerNow()
    else if (listening) pauseListening()
    else startListening(paused)
    pushState()
  })

  // ---- phone UI commands ------------------------------------------------------

  ui.onOpen(() => {
    pruneMemory()
    pushState()
  })
  ui.on("request-state", () => {
    pruneMemory()
    pushState()
  })
  ui.on("start-listening", () => startListening(paused))
  ui.on("stop-listening", () => stopListening())
  ui.on("answer-now", () => void answerNow())
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))
  ui.on("show-answer", ({id}) => {
    pruneMemory()
    const card = answers.find((a) => a.id === id)
    if (card) {
      error = ""
      showAnswerOnLens(card)
    }
    pushState()
    renderStatusLens()
  })
  ui.on("clear-heard", () => {
    lines = []
    interim = ""
    lastHeardText = ""
    lastFiredKey = ""
    notice = "Heard words cleared."
    pushState()
    renderStatusLens()
  })
  ui.on("clear-all", () => clearAll())

  ui.on(
    "save-settings",
    ({apiKey: newKey, model: newModel, retentionMin: newRetention, answerHoldSec: newHold, pauseMs: newPause, lensDensity: newDensity}) => {
      if (newKey.trim()) apiKey = newKey.trim() // blank = keep stored key
      model = newModel.trim() || DEFAULT_MODEL
      if (ALLOWED_RETENTION_MIN.includes(newRetention)) retentionMin = newRetention
      if (ALLOWED_ANSWER_HOLD.includes(newHold)) answerHoldSec = newHold
      if (ALLOWED_PAUSE_MS.includes(newPause)) pauseMs = newPause
      if (newDensity === "comfortable" || newDensity === "dense" || newDensity === "maximum") {
        lensDensity = newDensity
      }
      pruneMemory()
      void session.storage
        .setMultiple({
          [STORAGE_KEYS.apiKey]: apiKey,
          [STORAGE_KEYS.model]: model,
          [STORAGE_KEYS.retentionMin]: String(retentionMin),
          [STORAGE_KEYS.answerHoldSec]: String(answerHoldSec),
          [STORAGE_KEYS.pauseMs]: String(pauseMs),
          [STORAGE_KEYS.lensDensity]: lensDensity,
          [STORAGE_KEYS.legacyTranscript]: "",
          [STORAGE_KEYS.legacyCards]: "",
          [STORAGE_KEYS.legacyHeardWords]: "",
          [STORAGE_KEYS.legacyHistory]: "",
        })
        .catch(() => undefined)
      if (apiKey && error.startsWith("No Gemini API key")) error = ""
      const card = currentAnswer()
      if (answerOnLens && card) showAnswerOnLens(card)
      pushState()
      renderStatusLens()
    },
  )

  await hydrate()
})
