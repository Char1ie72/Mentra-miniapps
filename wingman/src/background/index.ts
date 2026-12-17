/**
 * Wingman — background JSContext entry point.
 *
 * ONLY while the user has explicitly switched listening on, it
 * transcribes the conversation and every so often (default ~40 seconds,
 * if at least 25 new words have been heard) asks Gemini for one small
 * card to help join in: the topic in brief, 2-3 short natural lines he
 * could actually say (a question, an observation, light humour), and one
 * useful fact. Shown paged on the lens, pages auto-advancing hands-free
 * (default 15 seconds per page) before auto-hiding back to a minimal
 * listening indicator — heard words are never shown on the lens, and no
 * transcript is shown on the phone either. It never listens by default
 * and never starts on its own. NO_CARD (nothing shown) when there is
 * nothing useful to add, or when the conversation seems private,
 * personal, distressing, medical, financial, or about someone present
 * in a sensitive way — the prompt is told to sit those out entirely.
 *
 * Privacy: the transcript lives only in background memory for the
 * current listening session and is cleared on Stop; it is never
 * persisted. History is suggestion cards only. While listening, chunks
 * of transcript (the last ~500 words) are sent to Google's Gemini API
 * using the user's own API key (entered in the phone UI Settings,
 * stored in session.storage, never bundled with the app, never sent
 * back to the UI layer). Stop listening any time; nothing is sent
 * while paused. Sharing a card is manual only.
 *
 * Galaxy Watch bezel paging: the G1 Bezel phone companion posts silent
 * notifications titled G1_SCROLL_DOWN / G1_SCROLL_UP (and
 * G1_SCROLL_TOP) when Charlie turns the watch bezel. This miniapp reads
 * phone notifications only to match those command titles — other
 * notifications are ignored, never stored, never shown, never sent
 * anywhere. A bezel turn pages the card currently on the lens and
 * pauses auto-paging briefly.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {
  AppState,
  Channels,
  InfoCard,
  LensDensity,
} from "../shared/channels"

/** One heard line, kept only in memory for this listening session. */
interface TranscriptLine {
  at: number
  text: string
  language?: string
}

const DEFAULT_MODEL = "gemini-3.5-flash-lite"
const DEFAULT_INTERVAL_SEC = 40
const ALLOWED_INTERVALS = [30, 40, 45, 60]
/** Seconds each card page stays on the lens before auto-advancing. */
const DEFAULT_CARD_SHOW_SEC = 15
const ALLOWED_CARD_SHOW = [10, 15, 30, 60]
/**
 * Lens text density = wrap width in characters per line. The G1 text
 * wall is 5 lines at ~576px usable width with a proportional font, and
 * font size cannot be changed via Mentra — so the only lever is how
 * much text we pack per line/page. Mentra re-wraps pixel-aware; our
 * wrap is pre-pagination. Dense (46) is the default; if lines get cut
 * off on the glasses, step down to Comfortable in Settings.
 */
const DENSITY_WIDTHS: Record<LensDensity, number> = {
  comfortable: 38,
  dense: 46,
  maximum: 52,
}
const DEFAULT_DENSITY: LensDensity = "dense"
/** Lines in the G1 firmware text wall — card pages use all of them. */
const LENS_LINES_PER_PAGE = 5
/** Minimum new words of speech before an automatic suggestion check. */
const MIN_NEW_WORDS = 8
/** Words of recent transcript sent as context with each request. */
const CONTEXT_WORDS = 300
/** Bezel command notifications are debounced so one turn can't skip pages. */
const BEZEL_DEBOUNCE_MS = 250
/** Seconds auto-paging pauses after a bezel page turn (at least). */
const BEZEL_PAUSE_SEC = 30
const NEXT_GESTURES = new Set(["swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
// double_tap is Mentra's host screen-off gesture on the G1 and cannot be
// overridden via this SDK, so it is recorded in the diagnostic but unused.
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])
const STORAGE_KEYS = {
  apiKey: "geminiApiKey",
  model: "geminiModel",
  intervalSec: "intervalSec",
  cardShowSec: "cardShowSec",
  lensDensity: "lensDensity",
  pace: "pace",
  // Suggestion-card history only. There is deliberately no transcript
  // storage key: heard words are never persisted.
  cards: "lastCards",
} as const

const CARD_PROMPT = `You help one person join in a real conversation they are listening to through smart glasses. The transcript may contain recognition errors; infer sensibly and do not invent facts or personal details about the speakers. You do not know which speaker, if any, is the wearer.

SENSITIVITY — sit this one out: if the conversation seems private, personal, distressing, medical, financial, or about someone present in a sensitive way (health, money, relationships, grief, conflict, someone being criticised or discussed behind their back), reply with exactly: NO_CARD. Speech from TV, radio, news or one person talking still counts: suggest lines about that topic. Only reply NO_CARD for music lyrics, adverts, pure logistics, repetition, or too little substance to work with.

Otherwise, suggest things the wearer could naturally say next to join in. Lines must sound like a real person talking, not a quiz show host, not a comedian doing a bit, and not try-hard: plain British English, short, warm, easy to say out loud exactly as written. No puns unless they fall out naturally, no "fun fact!" energy, no showing off, no lecturing, nothing that pretends the wearer knows more than they do. A good line opens the conversation up rather than closing it down.

Reply in EXACTLY this plain-text format (no markdown, no extra lines):
TOPIC: <3-5 words only>
SAY: <THE single best line to say next, under 70 characters>
SAY: <a short observation or reaction a real person might chip in with>
SAY: <optional third line: light humour, only if it comes naturally; omit rather than force it>
KNOW: <one useful, accurate fact that adds something; if unsure, keep it general rather than inventing a number or date>

Each SAY line under 80 characters, KNOW under 90. Be brief. Do not repeat or rephrase suggestions already given in the previous suggestions list — offer something fresh, and if the topic has moved on, follow the new topic.

Previous suggestions already given (do not repeat these):
`

/** Wrap text to a fixed character width for the lens. */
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
      if (line.length === 0) {
        line = word
      } else if (line.length + 1 + word.length <= width) {
        line += " " + word
      } else {
        out.push(line)
        line = word
      }
      // Very long single words: hard-split so nothing is clipped away.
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

type BezelCommand = "next" | "prev" | "top"

/**
 * Match a bezel command in a notification, exactly as proven by the
 * Watch Scroll Test miniapp: case-insensitive, title + content.
 *   G1_SCROLL_DOWN / G1 NEXT -> next page
 *   G1_SCROLL_UP   / G1 PREV -> previous page
 *   G1_SCROLL_TOP            -> first page
 * Anything else is not a command and is ignored entirely.
 */
function matchBezelCommand(title: string, content: string): BezelCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

registerMiniapp(async (session) => {
  // The session's UI bus is untyped by default; bind it to our registry.
  const ui = session.ui as unknown as UIModule<Channels>
  let listening = false
  let thinking = false
  let lines: TranscriptLine[] = []
  let interim = ""
  let cards: InfoCard[] = []
  let currentCardId: number | null = null
  let error = ""
  let notice = ""
  let apiKey = ""
  let model = DEFAULT_MODEL
  let intervalSec = DEFAULT_INTERVAL_SEC
  let pace: "fast" | "normal" = "fast"
  let pauseTimer: ReturnType<typeof setTimeout> | null = null
  let lastRequestAt = 0
  let noCardRetryUsed = false
  let cardShowSec = DEFAULT_CARD_SHOW_SEC
  let lensDensity: LensDensity = DEFAULT_DENSITY
  /** True only while a card is within its on-lens display window. */
  let cardOnLens = false
  let cardPageTimer: ReturnType<typeof setTimeout> | null = null
  let requestCount = 0
  let lastCheckResult = "Not checked yet"
  let lastCheckAt: number | null = null
  let lastHeardAt: number | null = null
  let startedAt: number | null = null
  let page = 0
  let cardPages: string[] = []
  let unsubscribeTranscription: (() => void) | null = null
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastBezelCommand: BezelCommand | null = null
  let lastBezelAt: number | null = null
  let bezelCount = 0
  let bezelNote = ""
  const seenNotificationIds = new Set<string>()
  let lastBezelCommandAt = 0
  /** Total transcript words already covered by a card check. */
  let coveredWords = 0
  /** Earliest time the next automatic card check may run. */
  let nextCheckAt = 0
  let nextCardId = 1
  /** Bumped on Start/Stop so a request still in flight when listening
   *  stops is discarded instead of landing after the session ended. */
  let listeningSession = 0

  // ---- derived helpers --------------------------------------------------

  function totalWords(): number {
    return lines.reduce((sum, l) => sum + countWords(l.text), 0)
  }

  function newWords(): number {
    return Math.max(0, totalWords() - coveredWords)
  }

  function currentCard(): InfoCard | null {
    return cards.find((c) => c.id === currentCardId) ?? null
  }

  function lensWidth(): number {
    return DENSITY_WIDTHS[lensDensity]
  }

  function refreshCardPages(): void {
    const card = currentCard()
    // Title is line 1 of page 1; pages fill the full 5-line wall.
    if (card && card.say.length > 0) {
      const first = paginate(`${card.title}\nSay: ${card.say[0]}`, lensWidth(), LENS_LINES_PER_PAGE)
      const restText = [...card.say.slice(1).map((l) => `Say: ${l}`), card.know ? `Know: ${card.know}` : ""].filter(Boolean).join("\n")
      cardPages = restText ? [...first, ...paginate(restText, lensWidth(), LENS_LINES_PER_PAGE)] : first
    } else {
      cardPages = card ? paginate(`${card.title}\n${card.body}`, lensWidth(), LENS_LINES_PER_PAGE) : []
    }
    page = Math.min(page, Math.max(cardPages.length - 1, 0))
  }

  // ---- state push -------------------------------------------------------

  function snapshot(): AppState {
    return {
      listening,
      thinking,
      cards,
      currentCardId,
      error,
      notice,
      hasKey: apiKey.length > 0,
      model,
      intervalSec,
      pace,
      cardShowSec,
      lensDensity,
      cardOnLens,
      requestCount,
      lastCheckResult,
      lastCheckAt,
      heardWords: totalWords(),
      lastHeardAt,
      minNewWords: MIN_NEW_WORDS,
      newWords: newWords(),
      startedAt,
      page,
      pageCount: Math.max(cardPages.length, 1),
      lastInput,
      lastInputAt,
      lastBezelCommand,
      lastBezelAt,
      bezelCount,
      bezelNote,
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
      {
        type: "text",
        id: "title",
        box: {x: 0, y: 0, w, h: titleH},
        text: title,
      },
      {
        type: "text",
        id: "body",
        box: {x: 0, y: titleH, w, h: h - titleH},
        text: body,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  /** Render one text element filling the whole lens (card pages). */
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
   * Lens shows ONLY: a minimal listening/paused indicator, an error, or
   * a card within its display window. No control instructions are ever
   * shown on the lens (temple taps are not reliably delivered by Mentra
   * on the G1, so controls live in the phone UI). Heard words /
   * transcript are phone-UI only and are never rendered on the lens.
   */
  function renderStatusLens(): void {
    const header = `Wingman · ${listening ? "listening" : "paused"}`
    if (error) {
      renderLens(header, error)
      return
    }
    if (thinking && listening) { renderLens(header, "● thinking…"); return }
    const card = currentCard()
    if (cardOnLens && card && cardPages.length > 0) {
      // Card pages use the FULL 5-line wall: no separate header or
      // footer line (that used to send up to 7 lines into a 5-line
      // wall). The page indicator rides on the last line if it fits.
      let text = cardPages[page] ?? ""
      if (cardPages.length > 1) {
        const indicator = ` ·${page + 1}/${cardPages.length}`
        const lines = text.split("\n")
        const last = lines[lines.length - 1] ?? ""
        if (last.length + indicator.length <= lensWidth()) {
          lines[lines.length - 1] = last + indicator
          text = lines.join("\n")
        }
        // else: page is full — drop the indicator (phone UI shows it).
      }
      renderLensFull(text)
      return
    }
    if (listening) {
      renderLens(header, thinking ? "● listening — thinking of something to say…" : !apiKey ? "● listening\nNo Gemini key yet — add it in Wingman Settings on your phone" : `● listening · ${newWords()}/${MIN_NEW_WORDS} words`)
    } else {
      renderLens(header, "○ paused")
    }
  }

  // ---- card on-lens display window --------------------------------------
  // A card's pages auto-advance hands-free: each page shows for
  // cardShowSec seconds, then the next page appears; after the last
  // page's time the card auto-hides back to the listening indicator.
  // (Temple taps are not delivered on Charlie's G1, so nothing may rely
  // on manual paging.) Manual paging from the phone UI pauses
  // auto-advance briefly — that page gets extra time before advancing
  // resumes. A new card replaces the old one and restarts at page 1.

  /** Extra seconds a manually-paged-to page gets before auto-advance resumes. */
  const MANUAL_PAGE_PAUSE_SEC = 15

  function cancelCardPageTimer(): void {
    if (cardPageTimer !== null) {
      clearTimeout(cardPageTimer)
      cardPageTimer = null
    }
  }

  function armCardPageTimer(extraSec = 0): void {
    cancelCardPageTimer()
    cardPageTimer = setTimeout(
      () => {
        cardPageTimer = null
        if (!cardOnLens) return
        if (page < cardPages.length - 1) {
          page += 1
          pushState()
          renderStatusLens()
          armCardPageTimer()
        } else {
          cardOnLens = false
          pushState()
          renderStatusLens()
        }
      },
      (cardShowSec + extraSec) * 1000,
    )
  }

  /** Put the current card on the lens and (re)start its page timer. */
  function showCurrentCardOnLens(extraSec = 0): void {
    if (!currentCard() || cardPages.length === 0) return
    cardOnLens = true
    armCardPageTimer(extraSec)
  }

  function hideCardFromLens(): void {
    cancelCardPageTimer()
    cardOnLens = false
  }

  // ---- persistence ------------------------------------------------------

  async function persistSession(): Promise<void> {
    try {
      await session.storage.setMultiple({
        [STORAGE_KEYS.cards]: JSON.stringify(cards),
      })
    } catch {
      // Storage is best-effort; the in-memory state still works.
    }
  }

  async function hydrate(): Promise<void> {
    try {
      const stored = await session.storage.getAll()
      apiKey = stored[STORAGE_KEYS.apiKey] ?? ""
      model = stored[STORAGE_KEYS.model] || DEFAULT_MODEL
      const storedInterval = Number(stored[STORAGE_KEYS.intervalSec])
      if (ALLOWED_INTERVALS.includes(storedInterval)) {
        intervalSec = storedInterval
      }
      const storedCardShow = Number(stored[STORAGE_KEYS.cardShowSec])
      if (ALLOWED_CARD_SHOW.includes(storedCardShow)) {
        cardShowSec = storedCardShow
      }
      if (stored[STORAGE_KEYS.pace] === "normal" || stored[STORAGE_KEYS.pace] === "fast") pace = stored[STORAGE_KEYS.pace] as "fast" | "normal"
      const storedDensity = stored[STORAGE_KEYS.lensDensity]
      if (
        storedDensity === "comfortable" ||
        storedDensity === "dense" ||
        storedDensity === "maximum"
      ) {
        lensDensity = storedDensity
      }
      const rawCards = stored[STORAGE_KEYS.cards]
      if (rawCards) {
        const parsed: unknown = JSON.parse(rawCards)
        if (Array.isArray(parsed)) {
          cards = parsed
            .filter(
              (c): c is InfoCard =>
                typeof c === "object" &&
                c !== null &&
                typeof (c as InfoCard).title === "string" &&
                typeof (c as InfoCard).body === "string",
            )
            .map((c) => ({
              ...c,
              topic: c.topic ?? c.title.replace(/^Topic:\s*/, ""),
              say: Array.isArray(c.say) ? c.say : [],
              know: c.know ?? "",
            }))
        }
      }
      if (cards.length > 0) {
        currentCardId = cards[0].id
        nextCardId = Math.max(...cards.map((c) => c.id)) + 1
      }
      // A restored card stays in phone-UI history only; it is not put
      // back on the lens (cardOnLens starts false). No transcript is
      // restored — none is ever stored — and listening never resumes
      // on its own.
    } catch {
      // First run / unreadable storage: start clean.
    }
    refreshCardPages()
    pushState()
    renderStatusLens()
  }

  // ---- listening --------------------------------------------------------

  function startListening(): void {
    if (listening) return
    listening = true
    listeningSession += 1
    // Fresh session: nothing heard in a previous session is carried over.
    lines = []
    interim = ""
    coveredWords = 0
    error = ""
    notice = ""
    hideCardFromLens()
    startedAt = Date.now()
    nextCheckAt = Date.now() + (pace === "fast" ? 4000 : 10000)
    lastCheckResult = apiKey ? `Waiting for speech (0/${MIN_NEW_WORDS} words)` : "No Gemini key saved — paste it in Settings below"
    lastHeardAt = null

    unsubscribeTranscription = session.transcription.on((data) => {
      const text = data.text.trim()
      if (!text) return
      if (data.isFinal) {
        const last = lines[lines.length - 1]
        // Guard against the same final line being delivered twice.
        if (!last || last.text !== text) {
          lines.push({at: Date.now(), text, language: data.language})
        }
        interim = ""
        lastHeardAt = Date.now()
        if (!thinking) lastCheckResult = newWords() >= MIN_NEW_WORDS ? "Enough speech heard — checking shortly" : `Waiting for more speech (${newWords()}/${MIN_NEW_WORDS} words)`
        pushState()
        if (!cardOnLens && !error) renderStatusLens()
        // Fast trigger: a short pause after speech = moment to join in.
        if (pauseTimer) clearTimeout(pauseTimer)
        pauseTimer = setTimeout(() => {
          pauseTimer = null
          if (listening && !thinking && newWords() >= MIN_NEW_WORDS && Date.now() - lastRequestAt >= (pace === "fast" ? 12000 : 30000)) void requestCard(false)
        }, pace === "fast" ? 2500 : 4000)
        // Heard words never go on the lens or the phone UI: they stay
        // in background memory until Stop clears them.
      } else {
        interim = text
      }
    })

    pushState()
    renderStatusLens()
  }

  function stopListening(): void {
    if (!listening) return
    listening = false
    listeningSession += 1
    // The transcript does not outlive the listening session.
    lines = []
    interim = ""
    coveredWords = 0
    if (unsubscribeTranscription) {
      unsubscribeTranscription()
      unsubscribeTranscription = null
    }
    interim = ""
    hideCardFromLens()
    void persistSession()
    pushState()
    renderStatusLens()
  }

  function clearAll(): void {
    stopListening()
    lines = []
    interim = ""
    cards = []
    hideCardFromLens()
    currentCardId = null
    cardPages = []
    page = 0
    error = ""
    notice = ""
    requestCount = 0
    coveredWords = 0
    startedAt = null
    void persistSession()
    pushState()
    renderStatusLens()
  }

  // ---- Gemini card generation -------------------------------------------

  function recentContext(): string {
    const all = lines.map((l) => l.text).join(" ")
    const words = all.split(/\s+/).filter(Boolean)
    return words.slice(-CONTEXT_WORDS).join(" ")
  }

  /**
   * Ask Gemini for one suggestion card. `force` ("More ideas" / triple
   * tap) skips the minimum-words threshold and asks for fresh lines
   * even if nothing new has been said since the last card, as long as
   * something has been heard this session.
   */
  async function requestCard(force: boolean): Promise<void> {
    if (!listening || thinking) return
    if (totalWords() === 0 && interim.trim()) {
      lines.push({at: Date.now(), text: interim.trim()})
      interim = ""
    }
    if (totalWords() === 0) {
      if (force) {
        notice = "Nothing heard yet — give it a few seconds of conversation first."
        lastCheckResult = "More ideas tapped, but nothing heard yet"
        lastCheckAt = Date.now()
        pushState()
      }
      return
    }
    if (!force && newWords() < MIN_NEW_WORDS) return

    if (!apiKey) {
      error =
        "No Gemini API key saved yet. Paste your free key in Settings in the phone app — listening continues, but no cards until then."
      lastCheckResult = "No Gemini key saved — paste it in Settings below"
      lastCheckAt = Date.now()
      nextCheckAt = Date.now() + 15000
      pushState()
      renderStatusLens()
      return
    }

    thinking = true
    lastRequestAt = Date.now()
    lastCheckResult = "Asking Gemini for suggestions…"
    lastCheckAt = Date.now()
    error = ""
    notice = ""
    pushState()
    renderStatusLens() // thinking replaces any stale card immediately

    const previous = cards
      .slice(0, 6)
      .flatMap((c) => c.say.map((line) => `- ${line}`))
      .join("\n")
    const prompt =
      CARD_PROMPT +
      (previous || "- (none yet)") +
      (force
        ? "\n\nGive fresh lines unless the topic is genuinely sensitive/private. TV, radio, news, small talk and one person talking all count — find one natural line."
        : "") +
      "\n\nRecent conversation transcript:\n" +
      recentContext()
    const wordsAtRequest = totalWords()
    const sessionAtRequest = listeningSession

    try {
      requestCount += 1
      const url =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent"
      const request = fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{parts: [{text: prompt}]}],
          generationConfig: {temperature: 0.6, maxOutputTokens: 300},
        }),
      })
      // The background JSContext may not support AbortController reliably,
      // so race the request against a plain timer instead.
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

      const parsed: unknown = JSON.parse(bodyText)
      if (sessionAtRequest !== listeningSession || !listening) {
        // Listening stopped while this was in flight: the session's
        // transcript is gone, so the card goes with it.
        return
      }
      const text = extractGeminiText(parsed).trim()
      // Whatever Gemini decided, this stretch of speech is now covered.
      coveredWords = wordsAtRequest
      nextCheckAt = Date.now() + (pace === "fast" ? 15000 : intervalSec * 1000)

      if (!text) {
        lastCheckResult = "Gemini returned an empty reply — will try again"
        notice = "Gemini returned an empty reply — still listening."
      } else if (text === "NO_CARD" || text.startsWith("NO_CARD")) {
        if (!noCardRetryUsed && !force) {
          noCardRetryUsed = true
          coveredWords = Math.max(0, wordsAtRequest - MIN_NEW_WORDS)
          lastCheckResult = "Sat out — retrying once, looser"
          setTimeout(() => void requestCard(true), 150)
        }
        noCardRetryUsed = false
        lastCheckResult = "Checked — Gemini sat this one out (nothing to add / sensitive topic)"
        notice = "Nothing to add just now — still listening. Tap More ideas to force fresh lines."
      } else {
        noCardRetryUsed = false
        lastCheckResult = "Suggestion card shown on lens"
        const card = parseCard(text)
        cards = [card, ...cards]
        currentCardId = card.id
        page = 0
        refreshCardPages()
        showCurrentCardOnLens()
        void persistSession()
      }
    } catch (err) {
      const httpStatus = (err as {httpStatus?: number})?.httpStatus
      // Back off instead of hammering: double the wait after a 429.
      nextCheckAt =
        Date.now() + (pace === "fast" ? 15000 : intervalSec * 1000) * (httpStatus === 429 ? 2 : 1)
      lastCheckResult = httpStatus ? `Gemini error HTTP ${httpStatus}` : "Gemini request failed"
      lastCheckAt = Date.now()
      error =
        err instanceof Error && err.message === "timeout"
          ? "Gemini took too long to reply. Still listening — will try again shortly."
          : err instanceof Error
            ? err.message
            : "Could not reach Gemini. Check the phone's internet connection. Still listening."
    } finally {
      thinking = false
      pushState()
      renderStatusLens()
    }
  }

  function parseCard(text: string): InfoCard {
    const cleaned = text
      .split("\n")
      .map((l) => l.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim())
      .filter(Boolean)
    const field = (label: string): string => {
      const line = cleaned.find((l) =>
        l.toUpperCase().startsWith(label + ":"),
      )
      return line ? line.slice(label.length + 1).trim() : ""
    }
    const topic = field("TOPIC")
    const say = cleaned
      .filter((l) => l.toUpperCase().startsWith("SAY:"))
      .map((l) => l.slice(4).trim().replace(/^["“]|["”]$/g, ""))
      .filter(Boolean)
      .slice(0, 3)
    const know = field("KNOW")
    if (say.length === 0) {
      // Model ignored the format: show what it said, honestly labelled,
      // rather than dropping a card the wearer is waiting for.
      const body = cleaned.join("\n").trim()
      return {
        id: nextCardId++,
        at: Date.now(),
        title: topic ? `Topic: ${topic}` : "Topic: joining in",
        topic: topic || "joining in",
        say: [],
        know,
        body: body || "No suggestion given.",
      }
    }
    const bodyLines = [
      ...say.map((line) => `Say: ${line}`),
      know ? `Know: ${know}` : "",
    ].filter(Boolean)
    return {
      id: nextCardId++,
      at: Date.now(),
      title: topic ? `Topic: ${topic}` : "Topic: joining in",
      topic: topic || "joining in",
      say,
      know,
      body: bodyLines.join("\n"),
    }
  }

  function geminiErrorMessage(httpStatus: number, bodyText: string): string {
    let detail = ""
    try {
      const parsed = JSON.parse(bodyText) as {
        error?: {message?: string; status?: string}
      }
      detail = parsed.error?.message ?? ""
    } catch {
      detail = bodyText.slice(0, 200)
    }
    if (httpStatus === 429) {
      return "Gemini free-tier limit reached for now (rate limit). Still listening — backing off before the next suggestion."
    }
    if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403) {
      return `Gemini rejected the request (${httpStatus}). Check your API key in Settings is correct and complete. Still listening. ${detail}`.trim()
    }
    if (httpStatus === 404) {
      return `Gemini could not find the model "${model}" (404). Check the model name in Settings — ${DEFAULT_MODEL} is the free default. Still listening.`
    }
    return `Gemini error ${httpStatus}. ${detail} Still listening — will try again shortly.`.trim()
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
          ? ((p as {text: string}).text)
          : "",
      )
      .join("")
  }

  // Automatic suggestion checks while listening. A light 5-second tick; the
  // real gates are nextCheckAt, enough new speech, and no request in
  // flight (all checked inside requestCard).
  setInterval(() => {
    if (!listening || thinking) return
    if (Date.now() < nextCheckAt) return
    if (newWords() < MIN_NEW_WORDS) {
      // Not enough new speech yet — check again in a few seconds rather
      // than resetting the full interval, so a card follows soon after
      // the conversation picks up.
      nextCheckAt = Date.now() + 2000
      return
    }
    void requestCard(false)
  }, 1000)

  // ---- paging -----------------------------------------------------------

  function setPage(next: number, pauseExtraSec = MANUAL_PAGE_PAUSE_SEC): void {
    if (cardPages.length === 0) return
    page = Math.min(Math.max(next, 0), cardPages.length - 1)
    // Manual paging (re)shows the card and pauses auto-advance briefly:
    // this page gets extra time before the pages start turning again.
    showCurrentCardOnLens(pauseExtraSec)
    pushState()
    renderStatusLens()
  }

  // ---- Galaxy Watch bezel paging ----------------------------------------
  // Chain (proven end to end 2026-12-17): watch bezel -> G1 Bezel watch
  // app -> G1 Bezel phone companion posts a silent notification titled
  // G1_SCROLL_DOWN / G1_SCROLL_UP -> here. Identical notificationIds are
  // deduped and commands debounced by 250ms, as in Watch Scroll Test.
  // A bezel turn only pages a card that is actually on the lens; with no
  // card showing it changes nothing on the lens and just updates the
  // phone-UI diagnostic, so the first test still proves the chain.

  function applyBezelCommand(command: BezelCommand): void {
    bezelCount += 1
    lastBezelCommand = command
    lastBezelAt = Date.now()
    if (!cardOnLens || cardPages.length === 0 || error) {
      bezelNote = error ? "card hidden by error" : "no card on lens"
      pushState()
      return
    }
    const target =
      command === "next" ? page + 1 : command === "prev" ? page - 1 : 0
    // Pause auto-paging for at least BEZEL_PAUSE_SEC after a bezel turn
    // (never shorten a longer per-page setting).
    const pauseExtraSec = Math.max(0, BEZEL_PAUSE_SEC - cardShowSec)
    setPage(target, pauseExtraSec)
    bezelNote = `page ${page + 1}/${cardPages.length}`
    pushState()
  }

  session.phone.notifications.on((data) => {
    const command = matchBezelCommand(data.title ?? "", data.content ?? "")
    if (!command) return // not ours: ignore, store nothing
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) {
      return // duplicate delivery of the same command
    }
    if (data.notificationId) {
      // Cap the dedupe set; old ids will not be redelivered.
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (now - lastBezelCommandAt < BEZEL_DEBOUNCE_MS) return
    lastBezelCommandAt = now
    applyBezelCommand(command)
  })

  function showCard(id: number): void {
    if (!cards.some((c) => c.id === id)) return
    currentCardId = id
    page = 0
    error = ""
    refreshCardPages()
    showCurrentCardOnLens()
    pushState()
    renderStatusLens()
  }

  // ---- glasses input ----------------------------------------------------
  // Controls are phone-based (Start/Stop, More ideas, Show on lens):
  // on Charlie's G1, Mentra did not deliver temple taps to this miniapp
  // at all (diagnostic stayed "none yet"). These handlers are kept,
  // harmless, in case Mentra ever does deliver them:
  //   single tap  = next card page if there is one, otherwise toggle
  //                 listening on/off
  //   triple tap  = more ideas (force fresh suggestions, if listening)
  //   long press  = clear everything and start fresh
  //   swipe down  = next card page, swipe up = previous card page
  // Double tap is Mentra's screen-off gesture: recorded, never used.
  // Subscribe unfiltered; unknown kinds still show in the phone-UI
  // diagnostic so we can see exactly what Mentra delivers.

  function recordInput(kind: string): void {
    lastInput = kind
    lastInputAt = Date.now()
  }

  function singleTapAction(): void {
    if (cardOnLens && cardPages.length > 1 && page < cardPages.length - 1) {
      setPage(page + 1)
    } else if (listening) {
      stopListening()
    } else {
      startListening()
    }
  }

  session.input.onTouch((data) => {
    recordInput(data.kind)
    if (data.kind === "single_tap") {
      singleTapAction()
    } else if (data.kind === "triple_tap") {
      void requestCard(true)
      pushState()
    } else if (data.kind === "long_press") {
      clearAll()
    } else if (NEXT_GESTURES.has(data.kind)) {
      if (cardOnLens) setPage(page + 1)
      pushState()
    } else if (PREV_GESTURES.has(data.kind)) {
      if (cardOnLens) setPage(page - 1)
      pushState()
    } else {
      pushState() // surface the unknown kind in the diagnostic line
    }
  })

  // Kept for glasses that do have a physical button.
  session.input.onButtonPress((data) => {
    recordInput(data.pressType === "long" ? "button_long" : "button_short")
    if (data.pressType === "long") clearAll()
    else singleTapAction()
  })

  // ---- phone UI commands ------------------------------------------------

  ui.onOpen(() => {
    pushState()
  })
  ui.on("request-state", () => pushState())
  ui.on("start-listening", () => startListening())
  ui.on("stop-listening", () => stopListening())
  ui.on("more-ideas", () => void requestCard(true))
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))
  ui.on("show-card", ({id}) => showCard(id))

  ui.on("save-settings", ({apiKey: newKey, model: newModel, intervalSec: newInterval, cardShowSec: newCardShow, lensDensity: newDensity, pace: newPace}) => {
    // An empty key field means "keep the stored key" so reopening Settings
    // and only changing the model never wipes the key.
    if (newKey.trim()) apiKey = newKey.trim()
    model = newModel.trim() || DEFAULT_MODEL
    if (ALLOWED_INTERVALS.includes(newInterval)) intervalSec = newInterval
    if (newPace === "fast" || newPace === "normal") pace = newPace
    if (ALLOWED_CARD_SHOW.includes(newCardShow)) cardShowSec = newCardShow
    if (newDensity === "comfortable" || newDensity === "dense" || newDensity === "maximum") {
      lensDensity = newDensity
    }
    void session.storage
      .setMultiple({
        [STORAGE_KEYS.apiKey]: apiKey,
        [STORAGE_KEYS.model]: model,
        [STORAGE_KEYS.intervalSec]: String(intervalSec),
        [STORAGE_KEYS.cardShowSec]: String(cardShowSec),
        [STORAGE_KEYS.lensDensity]: lensDensity,
        [STORAGE_KEYS.pace]: pace,
      })
      .catch(() => undefined)
    if (apiKey && error.startsWith("No Gemini API key")) error = ""
    // Re-paginate at the (possibly new) density straight away, so a
    // card currently on the lens reflows immediately.
    refreshCardPages()
    // Apply a changed per-page duration to a card currently on the lens.
    if (cardOnLens) armCardPageTimer()
    pushState()
    renderStatusLens()
  })

  ui.on("clear-all", () => clearAll())

  ui.on("share-card", ({id}) => {
    const card = cards.find((c) => c.id === id)
    if (!card) return
    void session.system
      .share({title: card.title, text: `${card.title}\n${card.body}`})
      .catch(() => undefined)
  })

  await hydrate()
})
