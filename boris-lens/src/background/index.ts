/**
 * Boris Lens — background JSContext entry point.
 *
 * Ask a question out loud, get a brief answer on the glasses lens.
 *
 * Honest framing: this is NOT literally Boris the agent — Boris has no
 * API endpoint a miniapp can call. Answers come from Google Gemini
 * (Charlie's own free key, entered in Settings on the phone) with a
 * Boris persona prompt: warm, direct, British English, lens-brief.
 * It has no access to Charlie's email, calendar, memory or tools, and
 * the UI/README say so plainly.
 *
 * Only while listening is explicitly switched on (phone UI Start/Stop;
 * never auto-starts): final transcription lines build up a question;
 * after a short pause in speech the question is sent in ONE Gemini
 * request, with the last few exchanges as follow-up context. By
 * default a wake word is required: only speech starting with
 * "Hey Boris" (or "Boris" / "OK Boris") is acted on — all other
 * conversation is ignored and never sent anywhere. After an answer
 * there is a short follow-up window to ask again without the wake
 * word. The wake requirement can be switched off in Settings.
 * (Mentra cannot launch a closed miniapp by voice; listening must
 * be started in the phone UI first.) The answer shows paged on the lens (full
 * 5-line wall, dense wrap), pages auto-advance, then it auto-hides
 * back to a listening indicator. Galaxy Watch bezel turns pages via
 * the G1 Bezel companion's G1_SCROLL_DOWN / G1_SCROLL_UP silent
 * notifications — other notifications are ignored, never stored.
 * Watch button (same bridge): a tap posts G1_TOGGLE = start/pause
 * listening (wake-word gating still applies while listening); a long
 * press posts G1_AI = ask now (see askNow). Only the open miniapp
 * receives these; dedupe/debounce are shared with bezel paging.
 *
 * Privacy: questions (and recent Q&A context still within its
 * retention time) go to Gemini using the user's key, stored in
 * session.storage, never bundled, never sent back to the UI. Q&A
 * history lives only in memory, auto-deletes after the retention
 * setting (default 10 minutes; 0 = cleared once each answer has
 * been shown), and is never persisted; any history an old version
 * saved is purged on load and never restored. Nothing is sent
 * while paused.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AppState, Channels, Exchange, LensDensity} from "../shared/channels"

const DEFAULT_MODEL = "gemini-3.5-flash-lite"
const DEFAULT_CARD_SHOW_SEC = 15
const ALLOWED_CARD_SHOW = [10, 15, 30, 60]
const DENSITY_WIDTHS: Record<LensDensity, number> = {
  comfortable: 38,
  dense: 46,
  maximum: 52,
}
const DEFAULT_DENSITY: LensDensity = "dense"
const LENS_LINES_PER_PAGE = 5
/** Pause after the last final line before treating speech as a question. */
const QUESTION_PAUSE_MS = 2500
/** Ignore utterances shorter than this many words (noise / filler). */
const MIN_QUESTION_WORDS = 3
/** After an answer, this long to ask a follow-up without "Hey Boris". */
const FOLLOWUP_WINDOW_MS = 20_000
/** Wake word heard but no question followed: fall back to waiting. */
const ARMED_TIMEOUT_MS = 20_000
/** Past exchanges included as follow-up context. */
const CONTEXT_EXCHANGES = 4
/** Q&A history is memory-only and auto-deleted after this many
 *  minutes (rolling, from when each answer arrived). 0 = don't
 *  keep: cleared once each answer has been shown on the lens. */
const DEFAULT_HISTORY_RETENTION_MIN = 10
const ALLOWED_HISTORY_RETENTION_MIN = [10, 2, 0]
/** How often expired history is pruned, even while idle/paused. */
const PRUNE_TICK_MS = 5000
const WATCH_DEBOUNCE_MS = 250
const BEZEL_PAUSE_SEC = 30
const NEXT_GESTURES = new Set(["swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])
const STORAGE_KEYS = {
  apiKey: "geminiApiKey",
  model: "geminiModel",
  cardShowSec: "cardShowSec",
  lensDensity: "lensDensity",
  wakeWordRequired: "wakeWordRequired",
  historyRetentionMin: "historyRetentionMin",
  // Legacy key from versions that persisted Q&A history. Only ever
  // overwritten with "" now, to purge anything an old version saved.
  // There is deliberately no history storage key: Q&A is memory-only.
  legacyExchanges: "lastExchanges",
} as const

const PERSONA_PROMPT = `You are Boris, Charlie's personal assistant, answering on his smart glasses lens. Be warm, direct and genuinely helpful, in plain British English. No waffle, no "Great question!", no performative politeness — just help. Have opinions where it helps. Be honest when you don't know or can't do something: you are a lens assistant with no access to Charlie's email, calendar, messages, files or live accounts, so say so plainly if asked for those, and suggest he asks the real Boris in the Muse app.

The question was spoken aloud and transcribed; recognition errors are possible — infer sensibly.

Rules:
- Plain text only, no markdown, no bold, no headings.
- Keep it lens-brief: usually 30-80 words. A simple question gets a one-line answer. Only go longer (max ~120 words) if the question truly needs it.
- Short sentences. Short paragraphs or up to 4 short "- " bullet lines if listing.
- Answer the actual question first, detail after.
- Use the recent conversation for follow-ups ("what about tomorrow?", "and in miles?").
`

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

function paginate(text: string, width: number, linesPerPage: number): string[] {
  const lines = wrapText(text, width)
  const pages: string[] = []
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage).join("\n"))
  }
  return pages.length > 0 ? pages : [""]
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

/**
 * Wake phrase at the START of an utterance, tolerant of transcription
 * variants: "Hey Boris", "OK Boris", "Hi Boris", bare "Boris", and
 * common mis-hearings of the name. Returns the rest of the utterance
 * (the question, possibly empty), or null if no wake phrase.
 */
const WAKE_RE =
  /^\s*(?:hey|hi|hello|ok|okay|oi|a)?[\s,]+(?:boris|borris|boriss)\b[\s,.:;-]*/i
const WAKE_BARE_RE = /^\s*(?:boris|borris|boriss)\b[\s,.:;-]*/i

function matchWakePhrase(text: string): string | null {
  const m = WAKE_RE.exec(text) ?? WAKE_BARE_RE.exec(text)
  if (!m) return null
  return text.slice(m[0].length).trim()
}

/** Strip an optional spoken "Boris," / "Hey Boris" prefix. */
function stripWakeName(text: string): string {
  return matchWakePhrase(text) ?? text.trim()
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

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>
  let listening = false
  let thinking = false
  let pendingParts: string[] = []
  let interim = ""
  let exchanges: Exchange[] = []
  let currentExchangeId: number | null = null
  let error = ""
  let notice = ""
  let apiKey = ""
  let model = DEFAULT_MODEL
  let cardShowSec = DEFAULT_CARD_SHOW_SEC
  let lensDensity: LensDensity = DEFAULT_DENSITY
  let wakeWordRequired = true
  let historyRetentionMin = DEFAULT_HISTORY_RETENTION_MIN
  /** Wake phrase heard; collecting the question that follows it. */
  let armed = false
  let armedTimer: ReturnType<typeof setTimeout> | null = null
  /** Ask again without the wake word until this time. */
  let followUpUntil = 0
  let followUpTimer: ReturnType<typeof setTimeout> | null = null
  let ignoredCount = 0
  /** A lone "hey"/"ok" final that might pair with a following "Boris…". */
  let heldWakePrefix = false
  let answerOnLens = false
  let pageTimer: ReturnType<typeof setTimeout> | null = null
  let questionTimer: ReturnType<typeof setTimeout> | null = null
  let requestCount = 0
  let startedAt: number | null = null
  let page = 0
  let answerPages: string[] = []
  let unsubscribeTranscription: (() => void) | null = null
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let nextExchangeId = 1

  function pendingQuestion(): string {
    return pendingParts.join(" ").trim()
  }

  function currentExchange(): Exchange | null {
    return exchanges.find((e) => e.id === currentExchangeId) ?? null
  }

  function lensWidth(): number {
    return DENSITY_WIDTHS[lensDensity]
  }

  function refreshAnswerPages(): void {
    const ex = currentExchange()
    answerPages = ex ? paginate(ex.answer, lensWidth(), LENS_LINES_PER_PAGE) : []
    page = Math.min(page, Math.max(answerPages.length - 1, 0))
  }

  /**
   * Privacy: Q&A history lives only in memory, never in storage.
   * Rolling auto-delete: exchanges older than the retention setting
   * are dropped (default 10 minutes from when the answer arrived).
   * Retention 0 ("don't keep") drops every exchange shortly after
   * its answer has been shown. The current exchange is deferred
   * only while it is still on the lens, the brief follow-up window
   * is open, a follow-up question is being collected, or a
   * question is in flight — so pruning never pulls an answer off
   * the lens mid-read, loses follow-up context mid-question, or
   * breaks an in-flight question; it is dropped on the next prune
   * after that. Returns true if changed.
   */
  function pruneHistory(now = Date.now()): boolean {
    if (exchanges.length === 0) return false
    const cutoff = now - historyRetentionMin * 60_000
    const keepCurrent =
      answerOnLens ||
      thinking ||
      pendingParts.length > 0 ||
      now < followUpUntil
    const kept = exchanges.filter((ex) => {
      if (keepCurrent && ex.id === currentExchangeId) return true
      if (historyRetentionMin === 0) return false
      return ex.at >= cutoff
    })
    if (kept.length === exchanges.length) return false
    exchanges = kept
    if (
      currentExchangeId !== null &&
      !exchanges.some((e) => e.id === currentExchangeId)
    ) {
      currentExchangeId = null
      page = 0
    }
    refreshAnswerPages()
    return true
  }

  function wakeState(): AppState["wakeState"] {
    if (!wakeWordRequired) return "off"
    if (armed) return "armed"
    if (Date.now() < followUpUntil || answerOnLens) return "followup"
    return "waiting"
  }

  function snapshot(): AppState {
    return {
      listening,
      wakeWordRequired,
      wakeState: wakeState(),
      ignoredCount,
      thinking,
      pendingQuestion: pendingQuestion(),
      interim,
      exchanges,
      currentExchangeId,
      error,
      notice,
      hasKey: apiKey.length > 0,
      model,
      historyRetentionMin,
      cardShowSec,
      lensDensity,
      answerOnLens,
      requestCount,
      startedAt,
      page,
      pageCount: Math.max(answerPages.length, 1),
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

  /**
   * Lens shows ONLY: listening/paused/thinking indicator, an error, or
   * an answer within its display window. No tap instructions, no
   * transcript of the question.
   */
  function renderStatusLens(): void {
    const header = `Boris Lens · ${listening ? "Listening" : "Paused"}`
    if (error) {
      renderLens(header, error)
      return
    }
    if (thinking) {
      renderLens(header, "Boris is thinking…")
      return
    }
    const ex = currentExchange()
    if (answerOnLens && ex && answerPages.length > 0) {
      let text = answerPages[page] ?? ""
      if (answerPages.length > 1) {
        const indicator = ` ·${page + 1}/${answerPages.length}`
        const lines = text.split("\n")
        const last = lines[lines.length - 1] ?? ""
        if (last.length + indicator.length <= lensWidth()) {
          lines[lines.length - 1] = last + indicator
          text = lines.join("\n")
        }
      }
      renderLensFull(text)
      return
    }
    if (!listening) {
      renderLens(header, "○ Paused")
      return
    }
    const ws = wakeState()
    renderLens(
      header,
      ws === "waiting"
        ? '○ Say "Hey Boris"'
        : ws === "followup"
          ? "● Listening — follow-up?"
          : "● Listening — ask away",
    )
  }

  // ---- answer display window --------------------------------------------

  const MANUAL_PAGE_PAUSE_SEC = 15

  function cancelPageTimer(): void {
    if (pageTimer !== null) {
      clearTimeout(pageTimer)
      pageTimer = null
    }
  }

  function armPageTimer(extraSec = 0): void {
    cancelPageTimer()
    pageTimer = setTimeout(
      () => {
        pageTimer = null
        if (!answerOnLens) return
        if (page < answerPages.length - 1) {
          page += 1
          pushState()
          renderStatusLens()
          armPageTimer()
        } else {
          answerOnLens = false
          // The answer has been shown: drop it now if it has expired
          // (or retention is "don't keep"), unless a follow-up
          // question is already being collected.
          pruneHistory()
          // Reading time doesn't eat the follow-up window.
          openFollowUpWindow()
          pushState()
          renderStatusLens()
        }
      },
      (cardShowSec + extraSec) * 1000,
    )
  }

  function showAnswerOnLens(extraSec = 0): void {
    if (!currentExchange() || answerPages.length === 0) return
    answerOnLens = true
    armPageTimer(extraSec)
  }

  function hideAnswerFromLens(): void {
    cancelPageTimer()
    answerOnLens = false
  }

  // ---- persistence ------------------------------------------------------

  /** Overwrite any Q&A history an old version saved with "". History
   *  itself is memory-only and is never written to storage. */
  function purgeLegacyHistory(): void {
    void session.storage
      .set(STORAGE_KEYS.legacyExchanges, "")
      .catch(() => undefined)
  }

  async function hydrate(): Promise<void> {
    try {
      const stored = await session.storage.getAll()
      apiKey = stored[STORAGE_KEYS.apiKey] ?? ""
      model = stored[STORAGE_KEYS.model] || DEFAULT_MODEL
      const storedCardShow = Number(stored[STORAGE_KEYS.cardShowSec])
      if (ALLOWED_CARD_SHOW.includes(storedCardShow)) cardShowSec = storedCardShow
      const storedWake = stored[STORAGE_KEYS.wakeWordRequired]
      if (storedWake === "0") wakeWordRequired = false
      else if (storedWake === "1") wakeWordRequired = true
      const storedDensity = stored[STORAGE_KEYS.lensDensity]
      if (storedDensity === "comfortable" || storedDensity === "dense" || storedDensity === "maximum") {
        lensDensity = storedDensity
      }
      const storedRetention = stored[STORAGE_KEYS.historyRetentionMin]
      if (
        storedRetention !== undefined &&
        ALLOWED_HISTORY_RETENTION_MIN.includes(Number(storedRetention))
      ) {
        historyRetentionMin = Number(storedRetention)
      }
      // Q&A history is never restored — none is stored any more.
      // Key and settings above carry over from the old version.
    } catch {
      // start clean
    }
    exchanges = []
    currentExchangeId = null
    purgeLegacyHistory()
    refreshAnswerPages()
    pushState()
    renderStatusLens()
  }

  // ---- listening / question capture -------------------------------------

  function cancelQuestionTimer(): void {
    if (questionTimer !== null) {
      clearTimeout(questionTimer)
      questionTimer = null
    }
  }

  function armQuestionTimer(): void {
    cancelQuestionTimer()
    questionTimer = setTimeout(() => {
      questionTimer = null
      const question = stripWakeName(pendingQuestion())
      pendingParts = []
      interim = ""
      const minWords = wakeWordRequired ? 1 : MIN_QUESTION_WORDS
      if (countWords(question) < minWords) {
        // Noise / filler: ignore quietly, keep listening.
        pushState()
        return
      }
      void askBoris(question)
    }, QUESTION_PAUSE_MS)
  }

  function cancelArmedTimer(): void {
    if (armedTimer !== null) {
      clearTimeout(armedTimer)
      armedTimer = null
    }
  }

  function disarm(): void {
    armed = false
    cancelArmedTimer()
  }

  function arm(): void {
    armed = true
    cancelArmedTimer()
    armedTimer = setTimeout(() => {
      armedTimer = null
      if (pendingParts.length === 0) {
        armed = false
        heldWakePrefix = false
        pushState()
        renderStatusLens()
      }
    }, ARMED_TIMEOUT_MS)
  }

  function openFollowUpWindow(): void {
    // Tracked even with the wake word off: the window also bounds
    // how long the current exchange is deferred from auto-delete
    // so a follow-up keeps its context (see pruneHistory).
    followUpUntil = Date.now() + FOLLOWUP_WINDOW_MS
    if (followUpTimer !== null) clearTimeout(followUpTimer)
    followUpTimer = setTimeout(() => {
      followUpTimer = null
      followUpUntil = 0
      pruneHistory()
      pushState()
      if (!answerOnLens && !thinking) renderStatusLens()
    }, FOLLOWUP_WINDOW_MS)
  }

  function closeFollowUpWindow(): void {
    followUpUntil = 0
    if (followUpTimer !== null) {
      clearTimeout(followUpTimer)
      followUpTimer = null
    }
  }

  /**
   * Gate one final transcription line. Returns the text to collect as
   * (part of) a question, or null to ignore the line entirely.
   */
  function gateFinalLine(text: string): string | null {
    if (!wakeWordRequired) return text
    if (armed || Date.now() < followUpUntil || answerOnLens) {
      // Already collecting / follow-up window: accept, stripping any
      // repeated wake phrase.
      return stripWakeName(text) || null
    }
    // A previous lone "hey"/"ok" may pair with this "Boris …" line.
    const candidate = heldWakePrefix ? `hey ${text}` : text
    heldWakePrefix = false
    const rest = matchWakePhrase(candidate)
    if (rest !== null) {
      arm()
      pushState()
      renderStatusLens()
      return rest || null
    }
    if (/^(hey|hi|ok|okay)[.!?]*$/i.test(text.trim())) {
      heldWakePrefix = true
      return null
    }
    ignoredCount += 1
    pushState()
    return null
  }

  function startListening(): void {
    if (listening) return
    listening = true
    error = ""
    notice = ""
    hideAnswerFromLens()
    pruneHistory()
    startedAt = Date.now()
    unsubscribeTranscription = session.transcription.on((data) => {
      const pruned = pruneHistory()
      const text = data.text.trim()
      if (!text) {
        if (pruned) pushState()
        return
      }
      if (data.isFinal) {
        interim = ""
        const accepted = gateFinalLine(text)
        if (accepted === null) {
          // Not for Boris: ignored, nothing sent anywhere.
          pushState()
          return
        }
        if (pendingParts[pendingParts.length - 1] !== accepted) {
          pendingParts.push(accepted)
        }
        pushState()
        renderStatusLens()
        // Pause in speech = end of question.
        if (!thinking) armQuestionTimer()
      } else {
        // Only surface interim speech that is (or may become) a question.
        if (!wakeWordRequired || armed || Date.now() < followUpUntil || answerOnLens) {
          interim = text
          // Still speaking: hold the question timer.
          cancelQuestionTimer()
          pushState()
        } else if (pruned) {
          pushState()
        }
      }
    })
    pushState()
    renderStatusLens()
  }

  function stopListening(): void {
    if (!listening) return
    listening = false
    cancelQuestionTimer()
    if (unsubscribeTranscription) {
      unsubscribeTranscription()
      unsubscribeTranscription = null
    }
    pendingParts = []
    interim = ""
    disarm()
    closeFollowUpWindow()
    heldWakePrefix = false
    hideAnswerFromLens()
    pruneHistory()
    purgeLegacyHistory()
    pushState()
    renderStatusLens()
  }

  /** Clear Q&A history now. Listening, any collected question and
   *  any in-flight request are left untouched — an answer still on
   *  its way will show as a new exchange, subject to retention. */
  function clearHistory(): void {
    exchanges = []
    currentExchangeId = null
    answerPages = []
    page = 0
    hideAnswerFromLens()
    notice = "Q&A history cleared."
    purgeLegacyHistory()
    pushState()
    renderStatusLens()
  }

  function clearAll(): void {
    stopListening()
    exchanges = []
    currentExchangeId = null
    answerPages = []
    page = 0
    error = ""
    notice = ""
    requestCount = 0
    startedAt = null
    purgeLegacyHistory()
    pushState()
    renderStatusLens()
  }

  // ---- Gemini answer ------------------------------------------------------

  async function askBoris(rawQuestion: string): Promise<void> {
    const question = stripWakeName(rawQuestion.trim())
    if (!question || thinking) return
    if (!apiKey) {
      error =
        "No Gemini API key saved yet. Paste your free key in Settings in the phone app — then ask again."
      pushState()
      renderStatusLens()
      return
    }
    // Prune expired history before building context, so nothing
    // past its retention time is sent. The current exchange is
    // still deferred here if its answer is on the lens or the
    // follow-up window is open, so follow-ups keep context even
    // on "don't keep". Context is captured before the lens hides
    // and the window closes; later prunes (tick, clear) cannot
    // break this in-flight question.
    pruneHistory()
    const context = exchanges
      .slice(0, CONTEXT_EXCHANGES)
      .reverse()
      .map((e) => `Charlie: ${e.question}\nBoris: ${e.answer}`)
      .join("\n\n")
    thinking = true
    error = ""
    notice = ""
    disarm()
    closeFollowUpWindow()
    hideAnswerFromLens()
    pushState()
    renderStatusLens()
    const now = new Date()
    const prompt =
      PERSONA_PROMPT +
      `\nCurrent date and time: ${now.toLocaleString("en-GB")}.` +
      (context ? `\n\nRecent conversation:\n${context}` : "") +
      `\n\nCharlie: ${question}\nBoris:`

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
          contents: [{parts: [{text: prompt}]}],
          generationConfig: {temperature: 0.5, maxOutputTokens: 400},
        }),
      })
      const response = await Promise.race([
        request,
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error("timeout")), 60_000),
        ),
      ])
      const bodyText = await response.text()
      if (!response.ok) {
        const err = new Error(geminiErrorMessage(response.status, bodyText))
        ;(err as Error & {httpStatus?: number}).httpStatus = response.status
        throw err
      }
      const answer = extractGeminiText(JSON.parse(bodyText) as unknown)
        .replace(/\*\*/g, "")
        .replace(/^#+\s*/gm, "")
        .trim()
      if (!answer) throw new Error("Gemini sent an empty answer. Ask again.")
      const exchange: Exchange = {
        id: nextExchangeId++,
        at: Date.now(),
        question,
        answer,
      }
      exchanges = [exchange, ...exchanges].slice(0, 30)
      currentExchangeId = exchange.id
      page = 0
      refreshAnswerPages()
      showAnswerOnLens()
      // Memory-only: nothing is persisted. Drop anything now past
      // retention (on "don't keep", everything except the answer
      // just shown).
      pruneHistory()
    } catch (err) {
      error =
        err instanceof Error && err.message === "timeout"
          ? "Gemini took too long to reply. Ask again."
          : err instanceof Error
            ? err.message
            : "Could not reach Gemini. Check the phone's internet connection."
      // The failed question is not added as an exchange; history
      // still within retention (or the follow-up window) is kept.
    } finally {
      thinking = false
      // Brief window to follow up without saying "Hey Boris" again;
      // extended again when the answer leaves the lens.
      if (listening) openFollowUpWindow()
      pruneHistory()
      pushState()
      renderStatusLens()
      // Speech that arrived while thinking becomes the next question.
      if (listening && pendingParts.length > 0) armQuestionTimer()
    }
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
      return "Gemini free-tier limit reached for now (rate limit). Wait a bit, then ask again."
    }
    if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403) {
      return `Gemini rejected the request (${httpStatus}). Check your API key in Settings is correct and complete. ${detail}`.trim()
    }
    if (httpStatus === 404) {
      return `Gemini could not find the model "${model}" (404). Check the model name in Settings — ${DEFAULT_MODEL} is the free default.`
    }
    return `Gemini error ${httpStatus}. ${detail} Ask again shortly.`.trim()
  }

  function extractGeminiText(parsed: unknown): string {
    if (typeof parsed !== "object" || parsed === null) return ""
    const candidates = (parsed as {candidates?: unknown}).candidates
    if (!Array.isArray(candidates) || candidates.length === 0) return ""
    const parts = (candidates[0] as {content?: {parts?: unknown}})?.content?.parts
    if (!Array.isArray(parts)) return ""
    return parts
      .map((p) =>
        typeof p === "object" && p !== null && typeof (p as {text?: unknown}).text === "string"
          ? (p as {text: string}).text
          : "",
      )
      .join("")
  }

  // ---- paging / bezel -----------------------------------------------------

  function setPage(next: number, pauseExtraSec = MANUAL_PAGE_PAUSE_SEC): void {
    if (answerPages.length === 0) return
    page = Math.min(Math.max(next, 0), answerPages.length - 1)
    showAnswerOnLens(pauseExtraSec)
    pushState()
    renderStatusLens()
  }

  /**
   * Watch long press (G1_AI) — ask now:
   *  - a question is already collected: send it immediately instead of
   *    waiting out the speech pause;
   *  - otherwise open the ask window now: start listening if paused,
   *    hide any answer, and treat the next speech as the question with
   *    no wake phrase (armed + follow-up window, ~20s to speak);
   *  - while thinking: no-op, the lens already says so.
   * Returns the diagnostic note for the phone UI.
   */
  function askNow(): string {
    if (thinking) {
      renderStatusLens()
      return "already thinking"
    }
    const pending = stripWakeName(pendingQuestion())
    if (listening && pending) {
      cancelQuestionTimer()
      pendingParts = []
      interim = ""
      void askBoris(pending)
      return "answering the collected question now"
    }
    const wasListening = listening
    if (!listening) startListening()
    hideAnswerFromLens()
    error = ""
    arm()
    openFollowUpWindow()
    pushState()
    renderStatusLens()
    return wasListening
      ? "ask now — next speech needs no wake phrase"
      : "started listening — ask now, no wake phrase needed"
  }

  function applyWatchCommand(command: WatchCommand): void {
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    if (command === "toggle") {
      // Watch button tap: start/pause listening. Starting does NOT arm
      // the wake gate — "Hey Boris" is still required while listening.
      if (listening) {
        stopListening()
        watchNote = "paused listening"
      } else {
        startListening()
        watchNote = "started listening"
      }
      pushState()
      return
    }
    if (command === "ai") {
      watchNote = askNow()
      pushState()
      return
    }
    if (!answerOnLens || answerPages.length === 0 || error || thinking) {
      watchNote = thinking ? "thinking" : error ? "answer hidden by error" : "no answer on lens"
      pushState()
      return
    }
    const target = command === "next" ? page + 1 : command === "prev" ? page - 1 : 0
    const pauseExtraSec = Math.max(0, BEZEL_PAUSE_SEC - cardShowSec)
    setPage(target, pauseExtraSec)
    watchNote = `page ${page + 1}/${answerPages.length}`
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
    pruneHistory()
    applyWatchCommand(command)
  })

  // Rolling auto-delete tick: runs even while idle or paused, so
  // expired Q&A is dropped without waiting for the next question.
  // (History is memory-only, so closing the miniapp discards it
  // regardless.)
  setInterval(() => {
    if (pruneHistory()) {
      pushState()
      renderStatusLens()
    }
  }, PRUNE_TICK_MS)

  function showExchange(id: number): void {
    pruneHistory()
    if (!exchanges.some((e) => e.id === id)) {
      // Expired (or cleared) since the phone UI last saw it.
      pushState()
      return
    }
    currentExchangeId = id
    page = 0
    error = ""
    refreshAnswerPages()
    showAnswerOnLens()
    pushState()
    renderStatusLens()
  }

  // ---- glasses input (diagnostic only; not relied on) ---------------------

  function recordInput(kind: string): void {
    lastInput = kind
    lastInputAt = Date.now()
  }

  session.input.onTouch((data) => {
    pruneHistory()
    recordInput(data.kind)
    if (NEXT_GESTURES.has(data.kind) && answerOnLens) setPage(page + 1)
    else if (PREV_GESTURES.has(data.kind) && answerOnLens) setPage(page - 1)
    else pushState()
  })

  session.input.onButtonPress((data) => {
    pruneHistory()
    recordInput(data.pressType === "long" ? "button_long" : "button_short")
    pushState()
  })

  // ---- phone UI commands --------------------------------------------------

  ui.onOpen(() => {
    pruneHistory()
    pushState()
  })
  ui.on("request-state", () => {
    pruneHistory()
    pushState()
  })
  ui.on("start-listening", () => {
    pruneHistory()
    startListening()
    pushState()
  })
  ui.on("stop-listening", () => {
    stopListening()
    pruneHistory()
    purgeLegacyHistory()
    pushState()
    renderStatusLens()
  })
  ui.on("ask-text", ({question}) => void askBoris(question))
  ui.on("next-page", () => {
    pruneHistory()
    setPage(page + 1)
    pushState()
  })
  ui.on("prev-page", () => {
    pruneHistory()
    setPage(page - 1)
    pushState()
  })
  ui.on("show-exchange", ({id}) => showExchange(id))

  ui.on("save-settings", ({apiKey: newKey, model: newModel, cardShowSec: newCardShow, lensDensity: newDensity, wakeWordRequired: newWake, historyRetentionMin: newRetention}) => {
    if (newKey.trim()) apiKey = newKey.trim()
    model = newModel.trim() || DEFAULT_MODEL
    if (ALLOWED_CARD_SHOW.includes(newCardShow)) cardShowSec = newCardShow
    if (newDensity === "comfortable" || newDensity === "dense" || newDensity === "maximum") {
      lensDensity = newDensity
    }
    if (ALLOWED_HISTORY_RETENTION_MIN.includes(newRetention)) {
      historyRetentionMin = newRetention
    }
    // A shorter retention applies straight away (current answer
    // still deferred while on the lens / in flight, as usual).
    pruneHistory()
    if (typeof newWake === "boolean" && newWake !== wakeWordRequired) {
      wakeWordRequired = newWake
      disarm()
      closeFollowUpWindow()
      heldWakePrefix = false
      pendingParts = []
      interim = ""
      cancelQuestionTimer()
    }
    void session.storage
      .setMultiple({
        [STORAGE_KEYS.apiKey]: apiKey,
        [STORAGE_KEYS.model]: model,
        [STORAGE_KEYS.cardShowSec]: String(cardShowSec),
        [STORAGE_KEYS.lensDensity]: lensDensity,
        [STORAGE_KEYS.wakeWordRequired]: wakeWordRequired ? "1" : "0",
        [STORAGE_KEYS.historyRetentionMin]: String(historyRetentionMin),
        [STORAGE_KEYS.legacyExchanges]: "",
      })
      .catch(() => undefined)
    if (apiKey && error.startsWith("No Gemini API key")) error = ""
    refreshAnswerPages()
    if (answerOnLens) armPageTimer()
    pushState()
    renderStatusLens()
  })

  ui.on("clear-all", () => clearAll())
  ui.on("clear-history", () => clearHistory())

  ui.on("share-exchange", ({id}) => {
    pruneHistory()
    const ex = exchanges.find((e) => e.id === id)
    if (!ex) {
      pushState()
      return
    }
    void session.system
      .share({title: "Boris Lens", text: `Q: ${ex.question}\nA: ${ex.answer}`})
      .catch(() => undefined)
  })

  await hydrate()
})
