/**
 * Fact Check Lens — background JSContext entry point.
 *
 * ONLY while the user has explicitly switched listening on, it
 * transcribes the news / conversation and, on a pause in speech (Fast
 * pace, default), asks Gemini
 * to fact-check the main claim just heard: a balanced card with the
 * claim in brief, a verdict (True / Mostly true / Mixed / Mostly
 * false / False / Unverified opinion), why in 1-2 lines, and one
 * fairly-stated alternative view. Shown paged on the lens, pages
 * auto-advancing hands-free (default 15 seconds per page) before
 * auto-hiding back to a minimal listening indicator — heard words are
 * never shown on the lens, only the last ~2 minutes show in the phone UI. It never
 * listens by default and never starts on its own. NO_CARD (nothing
 * shown) when there is no checkable claim — chat, music, adverts.
 *
 * Honest limits: Gemini has no live browsing here, so very recent
 * events may be unverifiable; the prompt tells it to say "Unverified
 * opinion" / unverified rather than guess, attribute disputed claims,
 * and stay neutral with no partisan leaning. Treat cards as a prompt
 * to check, not gospel.
 *
 * Privacy: heard words and cards are memory-only, never persisted,
 * and auto-delete after the retention setting (default 10 minutes,
 * or 2; 0 = don't keep: heard words cleared after each card, a card
 * kept only while on the lens then deleted). Heard words are cleared
 * on Stop; any transcript/cards an old version saved are purged on
 * load. While listening, chunks of transcript (the last ~300 words)
 * are sent to Google's Gemini API using the user's own API key (entered
 * in the phone UI Settings, stored in session.storage, never bundled
 * with the app, never sent back to the UI layer). Stop listening any
 * time; nothing is sent while paused. Sharing a card is manual only.
 *
 * Galaxy Watch bezel paging: the G1 Bezel phone companion posts silent
 * notifications titled G1_SCROLL_DOWN / G1_SCROLL_UP (and
 * G1_SCROLL_TOP) when Charlie turns the watch bezel. This miniapp reads
 * phone notifications only to match those command titles — other
 * notifications are ignored, never stored, never shown, never sent
 * anywhere. A bezel turn pages the card currently on the lens and
 * pauses auto-paging briefly.
 *
 * Galaxy Watch button (this version): the same companion posts
 * G1_TOGGLE on a watch button tap (start / pause — pausing keeps the
 * session, resuming continues it; listening never resumes by itself)
 * and G1_AI on a long press (Check now now). Only the open
 * miniapp receives them; deduped and debounced like bezel paging.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {
  AppState,
  Channels,
  InfoCard,
  LensDensity,
  TranscriptLine,
} from "../shared/channels"

const DEFAULT_MODEL = "gemini-3.5-flash-lite"
const DEFAULT_INTERVAL_SEC = 45
const ALLOWED_INTERVALS = [30, 45, 60, 90]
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
/** Minimum new words of speech before an automatic card check. */
const MIN_NEW_WORDS = 10
/** Words of recent transcript sent as context with each request. */
const CONTEXT_WORDS = 300
/** Heard words AND cards are memory-only and auto-deleted after
 *  this many minutes (rolling). 0 = don't keep: heard words are
 *  cleared after each card and a card is kept only while it is on
 *  the lens, then deleted as soon as it leaves/auto-hides. */
const DEFAULT_RETENTION_MIN = 10
const ALLOWED_RETENTION_MIN = [0, 2, 10]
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
  transcriptRetentionMin: "transcriptRetentionMin",
  // Legacy keys from versions that persisted heard words/cards.
  // Only ever overwritten with "" now, to purge old saves on load.
  legacyTranscript: "lastTranscript",
  liveWebCheck: "liveWebCheck",
  legacyCards: "lastCards",
} as const

const CARD_PROMPT = `You are a careful, neutral fact-checker listening through smart glasses to news or conversation. Today is {TODAY}. The transcript may contain recognition errors.

Work silently in this order:
1. Extract the single main claim EXACTLY as meant: keep its numbers, dates, names, units, negation and qualifiers ("may", "up to", "some"). Never strengthen or soften it. If a key number/name sounds garbled or ambiguous, verdict must be Unverified opinion.
2. Classify it: Fact, Opinion, or Prediction. Opinions, predictions and value judgements cannot be True/False: verdict Unverified opinion.
3. Check every element separately: who, what, when, where, how much, compared with what, over what period. A claim with one wrong element is at best Mixed/Mostly false. Watch traps: old statistics presented as current, cherry-picked start dates, correlation stated as cause, quotes out of context, superlatives ("biggest ever"), vague "studies show", percentages without a base, and similar-sounding names/places/dates you might confuse.
4. {EVIDENCE}
5. Calibrate confidence honestly. High = well-established or directly sourced. Medium = probably right but an element is uncertain. Low = unsure, recent, disputed or unverifiable: verdict MUST be Unverified opinion. Never guess a number, date or name to fill WHY; if you do not know the correct figure, say so.
6. Self-check before answering: could the opposite be true? Am I repeating the claim itself as if it were evidence? Would a specialist agree?

Balanced, neutral, no partisan leaning or mocking; attribute disputed claims; state the other view fairly.

Reply in EXACTLY this plain-text format (no markdown, no extra lines):
VERDICT: <one of: True | Mostly true | Mixed | Mostly false | False | Unverified opinion>
TYPE: <Fact | Opinion | Prediction>
CONFIDENCE: <High | Medium | Low>
CLAIM: <under 90 characters, exact numbers/dates kept, attributed if disputed>
WHY: <one short line; if claim is wrong, give the correct figure/fact if known>
OTHER VIEW: <one short line, alternative perspective fairly stated>

Plain British English, very short. Do not repeat previous claims. ALWAYS give a best-effort card if anything claim-like was said, including TV/radio/news and opinions (Unverified opinion). Reply exactly NO_CARD only for pure music lyrics, adverts, or speech with no claim at all.

Previous claims already checked (do not repeat these):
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

type WatchCommand = "G1_TOGGLE" | "G1_AI"

/**
 * Match a watch button command in a notification (same title + content,
 * case-insensitive matching as bezel paging):
 *   G1_TOGGLE -> watch button tap (start / pause)
 *   G1_AI     -> watch button long press (AI action now)
 * Only the open miniapp receives these. Anything else is ignored.
 */
function matchWatchCommand(title: string, content: string): WatchCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_TOGGLE")) return "G1_TOGGLE"
  if (haystack.includes("G1_AI")) return "G1_AI"
  return null
}

registerMiniapp(async (session) => {
  // The session's UI bus is untyped by default; bind it to our registry.
  const ui = session.ui as unknown as UIModule<Channels>
  let listening = false
  let paused = false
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
  let cardShowSec = DEFAULT_CARD_SHOW_SEC
  let lensDensity: LensDensity = DEFAULT_DENSITY
  let pace: "fast" | "normal" = "fast"
  let transcriptRetentionMin = DEFAULT_RETENTION_MIN
  let liveWebCheck = false
  let liveWebNote = ""
  let liveWebDisabledSession = false
  let pauseTimer: ReturnType<typeof setTimeout> | null = null
  let lastRequestAt = 0
  let lastCheckResult = ""
  let lastCheckAt: number | null = null
  let lastRawReply = ""
  let consecutiveNoCard = 0
  /** True only while a card is within its on-lens display window. */
  let cardOnLens = false
  let cardPageTimer: ReturnType<typeof setTimeout> | null = null
  let requestCount = 0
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
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  /** Brief lens state message after a watch command, then status returns. */
  let lensFlash = ""
  let lensFlashTimer: ReturnType<typeof setTimeout> | null = null
  const seenNotificationIds = new Set<string>()
  let lastBezelCommandAt = 0
  let lastWatchCommandAt = 0
  /** Total transcript words already covered by a card check. */
  let coveredWords = 0
  /** Earliest time the next automatic card check may run. */
  let nextCheckAt = 0
  let nextCardId = 1
  /** Bumped on start/pause/stop so an in-flight request landing
   *  after a pause is discarded instead of showing while paused. */
  let listeningSession = 0
  let requestSeq = 0

  // ---- derived helpers --------------------------------------------------

  function totalWords(): number {
    return lines.reduce((sum, l) => sum + countWords(l.text), 0)
  }

  function newWords(): number {
    return Math.max(0, totalWords() - coveredWords)
  }

  /**
   * Privacy: heard words live only in memory, never in storage.
   * Rolling auto-delete: lines older than the retention setting are
   * dropped (default 10 minutes). Retention 0 ("don't keep") drops
   * everything already covered by a card straight away, and anything
   * still uncovered after 2 minutes at most, so speech is only held
   * long enough to make the next card. Returns true if lines changed.
   */
  function pruneTranscript(now = Date.now()): boolean {
    const cutoff =
      transcriptRetentionMin === 0
        ? now - 2 * 60_000
        : now - transcriptRetentionMin * 60_000
    let remove = 0
    let removedWords = 0
    while (remove < lines.length) {
      const line = lines[remove]
      const coveredLine =
        transcriptRetentionMin === 0 &&
        removedWords + countWords(line.text) <= coveredWords
      if (line.at >= cutoff && !coveredLine) break
      removedWords += countWords(line.text)
      remove += 1
    }
    if (remove === 0) return false
    lines = lines.slice(remove)
    coveredWords = Math.max(0, coveredWords - removedWords)
    return true
  }

  /** Clear heard words now. Cards are kept (subject to their own
   *  auto-delete). Any card request
   *  still in flight is discarded so cleared speech makes no card. */
  function clearTranscript(): void {
    lines = []
    interim = ""
    coveredWords = 0
    listeningSession += 1
    notice = "Heard words cleared."
    pushState()
    renderStatusLens()
  }

  /** Lines the phone UI may show: only the last ~2 minutes, and none
   *  at all when retention is 0. The full retained window is never
   *  displayed. */
  function visibleLines(): TranscriptLine[] {
    if (transcriptRetentionMin === 0) return []
    const cutoff = Date.now() - 2 * 60_000
    return lines.filter((l) => l.at >= cutoff)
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
    if (card) {
      // Page 1 = verdict + claim only (the fast answer); why / other
      // view follow on later pages.
      const bodyLines = card.body.split("\n")
      const claimLine = bodyLines.find((l) => l.startsWith("Claim:")) ?? ""
      const rest = bodyLines.filter((l) => l !== claimLine).join("\n")
      cardPages = [
        ...paginate(`${card.title}\n${claimLine}`.trim(), lensWidth(), LENS_LINES_PER_PAGE),
        ...(rest ? paginate(rest, lensWidth(), LENS_LINES_PER_PAGE) : []),
      ]
    } else {
      cardPages = []
    }
    page = Math.min(page, Math.max(cardPages.length - 1, 0))
  }

  /**
   * Privacy: cards are memory-only, never persisted, and rolling
   * auto-delete on the same retention setting as heard words
   * (default 10 minutes, or 2). Retention 0 ("don't keep") keeps
   * only the current card and only while it is on the lens: every
   * older card goes straight away, and the current card is deleted
   * as soon as it leaves the lens / auto-hides (see hideCardFromLens
   * and the card page timer). An expired current card is removed
   * from the lens too. Returns true if any card was deleted.
   */
  function pruneCards(now = Date.now()): boolean {
    if (cards.length === 0) return false
    const kept =
      transcriptRetentionMin === 0
        ? cardOnLens && currentCardId !== null
          ? cards.filter((c) => c.id === currentCardId)
          : []
        : cards.filter((c) => c.at > now - transcriptRetentionMin * 60_000)
    if (kept.length === cards.length) return false
    const currentRemoved =
      currentCardId !== null && !kept.some((c) => c.id === currentCardId)
    cards = kept
    if (currentRemoved) {
      cancelCardPageTimer()
      cardOnLens = false
      currentCardId = cards[0]?.id ?? null
      page = 0
      refreshCardPages()
    }
    return true
  }

  /** Prune expired cards; if any went, refresh phone UI and lens. */
  function expireCards(): void {
    if (!pruneCards()) return
    pushState()
    renderStatusLens()
  }

  /** Clear cards now. Listening and heard words are untouched. */
  function clearCards(): void {
    cards = []
    currentCardId = null
    hideCardFromLens()
    cardPages = []
    page = 0
    notice = "Cards cleared."
    void purgeLegacyStorage()
    pushState()
    renderStatusLens()
  }

  // ---- state push -------------------------------------------------------

  function snapshot(): AppState {
    return {
      listening,
      paused,
      thinking,
      lines: visibleLines(),
      interim: transcriptRetentionMin === 0 ? "" : interim,
      cards,
      currentCardId,
      error,
      notice,
      hasKey: apiKey.length > 0,
      model,
      intervalSec,
      cardShowSec,
      lensDensity,
      pace,
      transcriptRetentionMin,
      liveWebCheck,
      liveWebNote,
      lastCheckResult,
      lastCheckAt,
      lastRawReply,
      minNewWords: MIN_NEW_WORDS,
      cardOnLens,
      requestCount,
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
    const header = `Fact Check · ${listening ? "listening" : "paused"}`
    if (lensFlash) {
      renderLens(header, lensFlash)
      return
    }
    if (error) {
      renderLens(header, error)
      return
    }
    if (thinking && listening) {
      renderLens(header, "● checking…")
      return
    }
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
      renderLens(header, !apiKey ? "● listening\nNo Gemini key yet" : `● listening · ${newWords()}/${MIN_NEW_WORDS} words`)
    } else {
      renderLens(header, "○ paused")
    }
  }


  /** Show a brief state message on the lens (watch command feedback),
   *  then return to the normal status/card/summary display. No control
   *  instructions and no transcript are ever flashed. */
  function showLensFlash(text: string): void {
    lensFlash = text
    if (lensFlashTimer !== null) clearTimeout(lensFlashTimer)
    lensFlashTimer = setTimeout(() => {
      lensFlashTimer = null
      lensFlash = ""
      renderStatusLens()
    }, 2500)
    renderStatusLens()
  }

  function clearLensFlash(): void {
    if (lensFlashTimer !== null) clearTimeout(lensFlashTimer)
    lensFlashTimer = null
    lensFlash = ""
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
          hideCardFromLens()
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
    clearLensFlash()
    cardOnLens = true
    armCardPageTimer(extraSec)
  }

  function hideCardFromLens(): void {
    cancelCardPageTimer()
    cardOnLens = false
    // Leaving the lens deletes the card under "don't keep" (and
    // prunes any expired cards under 2/10 minutes).
    pruneCards()
  }

  // ---- persistence ------------------------------------------------------

  /** Cards/heard words are memory-only: nothing is persisted. This
   *  only overwrites the legacy saved-transcript/cards keys empty,
   *  purging anything an old version saved. */
  async function purgeLegacyStorage(): Promise<void> {
    try {
      await session.storage.setMultiple({
        [STORAGE_KEYS.legacyTranscript]: "",
        [STORAGE_KEYS.legacyCards]: "",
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
      const storedDensity = stored[STORAGE_KEYS.lensDensity]
      if (
        storedDensity === "comfortable" ||
        storedDensity === "dense" ||
        storedDensity === "maximum"
      ) {
        lensDensity = storedDensity
      }
      if (stored[STORAGE_KEYS.pace] === "normal" || stored[STORAGE_KEYS.pace] === "fast") {
        pace = stored[STORAGE_KEYS.pace] as "fast" | "normal"
      }
      liveWebCheck = stored[STORAGE_KEYS.liveWebCheck] === "1"
      const storedRetention = Number(stored[STORAGE_KEYS.transcriptRetentionMin])
      if (ALLOWED_RETENTION_MIN.includes(storedRetention)) transcriptRetentionMin = storedRetention
      // Cards and heard words are memory-only and are never
      // restored: anything an old version saved under the legacy
      // keys is purged below, not loaded. Listening never resumes
      // on its own.
    } catch {
      // First run / unreadable storage: start clean.
    }
    cards = []
    currentCardId = null
    cardPages = []
    page = 0
    lines = []
    coveredWords = 0
    void purgeLegacyStorage()
    refreshCardPages()
    pushState()
    renderStatusLens()
  }

  // ---- listening --------------------------------------------------------

  /**
   * Start listening. With `resume` (watch button tap or phone Resume
   * after a pause) the paused session continues with its transcript,
   * covered words and cards kept (subject to auto-delete). Listening only ever starts
   * from an explicit phone/watch action — never by itself.
   */
  function startListening(resume = false): void {
    if (listening) return
    listening = true
    paused = false
    listeningSession += 1
    error = ""
    notice = ""
    hideCardFromLens()
    if (!resume || startedAt === null) startedAt = Date.now()
    nextCheckAt = Date.now() + (pace === "fast" ? 4000 : 10000)
    lastCheckResult = apiKey ? `Waiting for speech (0/${MIN_NEW_WORDS} words)` : "No Gemini key saved — paste it in Settings below"
    lastCheckAt = Date.now()

    unsubscribeTranscription = session.transcription.on((data) => {
      pruneTranscript()
      expireCards()
      const text = data.text.trim()
      if (!text) return
      if (data.isFinal) {
        const last = lines[lines.length - 1]
        // Guard against the same final line being delivered twice.
        if (!last || last.text !== text) {
          lines.push({at: Date.now(), text, language: data.language})
        }
        interim = ""
        if (!thinking) {
          lastCheckResult = newWords() >= MIN_NEW_WORDS ? "Enough speech heard — checking shortly" : `Waiting for more speech (${newWords()}/${MIN_NEW_WORDS} words)`
          lastCheckAt = Date.now()
        }
        pushState()
        if (!cardOnLens && !error) renderStatusLens()
        // Fast trigger: a pause after speech = check now, don't wait
        // for a fixed interval while the news moves on.
        if (pauseTimer) clearTimeout(pauseTimer)
        pauseTimer = setTimeout(() => {
          pauseTimer = null
          if (listening && !thinking && newWords() >= MIN_NEW_WORDS && Date.now() - lastRequestAt >= (pace === "fast" ? 20000 : 40000)) void requestCard(false)
        }, pace === "fast" ? 2500 : 4000)
        // Transcript is phone-UI only: heard words never go on the lens.
      } else {
        interim = text
        pushState()
      }
    })

    pushState()
    renderStatusLens()
  }

  /**
   * Pause (watch button tap): stop hearing, but keep the session —
   * transcript and cards stay (subject to auto-delete), resuming continues it. A request
   * still in flight is discarded; nothing is sent while paused.
   */
  function pauseListening(): void {
    if (!listening) return
    listening = false
    paused = true
    listeningSession += 1
    if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null }
    if (unsubscribeTranscription) {
      unsubscribeTranscription()
      unsubscribeTranscription = null
    }
    interim = ""
    hideCardFromLens()
    void purgeLegacyStorage()
    pushState()
    renderStatusLens()
  }

  /** Full stop (phone Stop). */
  function stopListening(): void {
    if (!listening && !paused) return
    listening = false
    paused = false
    listeningSession += 1
    if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null }
    if (unsubscribeTranscription) {
      unsubscribeTranscription()
      unsubscribeTranscription = null
    }
    // Heard words do not outlive Stop.
    lines = []
    interim = ""
    coveredWords = 0
    hideCardFromLens()
    void purgeLegacyStorage()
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
    void purgeLegacyStorage()
    pushState()
    renderStatusLens()
  }

  // ---- Gemini card generation -------------------------------------------

  function recentContext(): string {
    pruneTranscript()
    const all = lines.map((l) => l.text).join(" ")
    const words = all.split(/\s+/).filter(Boolean)
    return words.slice(-CONTEXT_WORDS).join(" ")
  }

  /**
   * Ask Gemini for one card. `force` (Check now / triple tap) skips the
   * minimum-words threshold but still needs some new speech.
   */
  async function requestCard(force: boolean): Promise<void> {
    expireCards()
    if (!listening || thinking) return
    if (force && newWords() === 0 && interim.trim()) {
      lines.push({at: Date.now(), text: interim.trim()})
      interim = ""
    }
    if (newWords() === 0) {
      if (force) {
        notice = "No new speech yet to check."
        pushState()
      }
      return
    }
    if (!force && newWords() < MIN_NEW_WORDS) return
    if (!force && Date.now() - lastRequestAt < (pace === "fast" ? 20000 : 40000)) return

    if (!apiKey) {
      error =
        "No Gemini API key saved yet. Paste your free key in Settings in the phone app — listening continues, but no cards until then."
      nextCheckAt = Date.now() + 15000
      if (transcriptRetentionMin === 0) hideCardFromLens()
      lastCheckResult = "No Gemini key saved — paste it in Settings below"
      lastCheckAt = Date.now()
      pushState()
      renderStatusLens()
      return
    }

    thinking = true
    // Thinking replaces the card on the lens: under "don't keep"
    // that deletes it rather than letting it reappear afterwards.
    if (transcriptRetentionMin === 0) hideCardFromLens()
    lastRequestAt = Date.now()
    lastCheckResult = "Asking Gemini to check the claim…"
    lastCheckAt = Date.now()
    clearLensFlash()
    const myRequest = ++requestSeq
    const sessionAtRequest = listeningSession
    error = ""
    notice = ""
    pushState()
    renderStatusLens() // checking replaces any stale card immediately

    const titles = cards.slice(0, 6).map((c) => `- ${c.body.split("\n")[0] ?? c.title}`).join("\n")
    const months = ["January","February","March","April","May","June","July","August","September","October","November","December"]
    const nowDate = new Date()
    const today = `${nowDate.getDate()} ${months[nowDate.getMonth()]} ${nowDate.getFullYear()}`
    const wantGrounded = liveWebCheck && !liveWebDisabledSession
    const evidence = wantGrounded
      ? "Use Google Search to verify before judging. Prefer primary/official sources, then reputable reporting; check each source's date and that it supports the exact claim, not a similar one. If search finds no reliable source, verdict Unverified opinion, confidence Low."
      : "You have NO live browsing and a knowledge cutoff. Judge only from well-established knowledge. Anything recent, breaking, today's figures, or beyond your cutoff = Unverified opinion, confidence Low. Do not present remembered detail as checked fact."
    const prompt =
      CARD_PROMPT.replace("{TODAY}", today).replace("{EVIDENCE}", evidence) +
      (titles || "- (none yet)") +
      (consecutiveNoCard >= 2 ? "\n\nYou sat out twice: give a best-effort card now, Unverified opinion if unsure." : "") +
      "\n\nRecent speech:\n" +
      recentContext()
    const wordsAtRequest = totalWords()

    const callGemini = async (grounded: boolean): Promise<{text: string; sources: string[]}> => {
      requestCount += 1
      const url =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent"
      const payload: Record<string, unknown> = {
        contents: [{parts: [{text: prompt}]}],
        generationConfig: {temperature: 0, maxOutputTokens: 350},
      }
      if (grounded) payload.tools = [{google_search: {}}]
      const request = fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(payload),
      })
      const response = await Promise.race([
        request,
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error("timeout")), 30_000),
        ),
      ])
      const bodyText = await response.text()
      if (!response.ok) {
        const err = new Error(geminiErrorMessage(response.status, bodyText))
        ;(err as Error & {httpStatus?: number}).httpStatus = response.status
        throw err
      }
      const parsed: unknown = JSON.parse(bodyText)
      return {text: extractGeminiText(parsed).trim(), sources: extractGroundingSources(parsed)}
    }

    try {
      let groundedUsed = false
      let sources: string[] = []
      let text = ""
      if (wantGrounded) {
        try {
          const r = await callGemini(true)
          text = r.text; sources = r.sources; groundedUsed = sources.length > 0
          liveWebNote = groundedUsed ? `Live web check used (${sources.join(", ")})` : "Live web check on, but no sources returned — treated as knowledge only"
        } catch (gerr) {
          // Grounding is not on the Gemini free tier (Gemini 3 models):
          // a free key gets 429. Fall back once, then stop retrying it
          // this session so we don't burn double requests every check.
          liveWebDisabledSession = true
          liveWebNote = "Live web check unavailable on this key (needs billing-enabled Gemini project) — using knowledge only this session"
          const r = await callGemini(false)
          text = r.text
        }
      } else {
        const r = await callGemini(false)
        text = r.text
      }
      if (sessionAtRequest !== listeningSession || !listening) return // paused/stopped mid-request
      // Whatever Gemini decided, this stretch of speech is now covered.
      coveredWords = wordsAtRequest
      pruneTranscript()
      nextCheckAt = Date.now() + (pace === "fast" ? 20000 : intervalSec * 1000)
      lastRawReply = text.replace(/\s+/g, " ").slice(0, 120)
      lastCheckAt = Date.now()

      if (!text) {
        lastCheckResult = "Gemini returned an empty reply — will try again"
        notice = "Gemini returned an empty reply — still listening."
      } else if (/^NO_CARD[.!]?$/i.test(text)) {
        consecutiveNoCard += 1
        lastCheckResult = "Checked — no claim in that stretch"
        notice = "No claim in that stretch — still listening."
      } else {
        consecutiveNoCard = 0
        lastCheckResult = "Verdict card shown on lens"
        const card = parseCard(text, sources, groundedUsed)
        cards = [card, ...cards]
        currentCardId = card.id
        page = 0
        refreshCardPages()
        showCurrentCardOnLens()
        pruneCards()
        void purgeLegacyStorage()
      }
    } catch (err) {
      if (sessionAtRequest !== listeningSession) return // paused/stopped mid-request
      const httpStatus = (err as {httpStatus?: number})?.httpStatus
      // Back off instead of hammering: double the wait after a 429.
      nextCheckAt =
        Date.now() + (pace === "fast" ? 20000 : intervalSec * 1000) * (httpStatus === 429 ? 2 : 1)
      lastCheckResult = httpStatus ? `Gemini error HTTP ${httpStatus}` : "Gemini request failed"
      lastCheckAt = Date.now()
      error =
        err instanceof Error && err.message === "timeout"
          ? "Gemini took too long to reply. Still listening — will try again shortly."
          : err instanceof Error
            ? err.message
            : "Could not reach Gemini. Check the phone's internet connection. Still listening."
    } finally {
      if (myRequest === requestSeq) thinking = false
      pruneCards()
      pushState()
      renderStatusLens()
    }
  }

  const VERDICTS = [
    "True",
    "Mostly true",
    "Mixed",
    "Mostly false",
    "False",
    "Unverified opinion",
  ] as const

  function parseCard(text: string, sources: string[] = [], grounded = false): InfoCard {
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
    const rawVerdict = field("VERDICT")
    const rawConfidence = field("CONFIDENCE").toLowerCase()
    const confidence: "High" | "Medium" | "Low" = rawConfidence.startsWith("high") ? "High" : rawConfidence.startsWith("med") ? "Medium" : "Low"
    const claimType = field("TYPE") || "Fact"
    let verdict =
      VERDICTS.find(
        (v) => v.toLowerCase() === rawVerdict.toLowerCase(),
      ) ??
      VERDICTS.find((v) =>
        rawVerdict.toLowerCase().includes(v.toLowerCase()),
      ) ??
      "Unverified opinion"
    // Precision gate: never show a firm verdict the model itself is
    // unsure about, and never mark opinion/prediction true or false.
    if (confidence === "Low" || /opinion|prediction/i.test(claimType)) verdict = "Unverified opinion"
    else if (confidence === "Medium" && verdict === "True") verdict = "Mostly true"
    else if (confidence === "Medium" && verdict === "False") verdict = "Mostly false"
    const claim = field("CLAIM")
    const why = field("WHY")
    const other = field("OTHER VIEW")
    if (!claim && !why) {
      // Model ignored the format: show what it said, honestly labelled.
      const body = cleaned.join("\n").trim()
      return {
        id: nextCardId++,
        at: Date.now(),
        title: `Verdict: ${verdict}`,
        verdict,
        confidence,
        claimType,
        sources,
        grounded,
        body: body || "No detail given.",
      }
    }
    const bodyLines = [
      claim ? `Claim: ${claim}` : "",
      `Confidence: ${confidence} · ${claimType} · ${grounded ? "live web" : "knowledge only"}`,
      why ? `Why: ${why}` : "",
      other ? `Other view: ${other}` : "",
      sources.length ? `Sources: ${sources.join(", ")}` : "",
    ].filter(Boolean)
    return {
      id: nextCardId++,
      at: Date.now(),
      title: `Verdict: ${verdict}`,
      verdict,
      confidence,
      claimType,
      sources,
      grounded,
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
      return "Gemini free-tier limit reached for now (rate limit). Still listening — backing off before the next card."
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

  function extractGroundingSources(parsed: unknown): string[] {
    try {
      const cand = (parsed as {candidates?: Array<{groundingMetadata?: {groundingChunks?: Array<{web?: {uri?: string; title?: string}}>}}>}).candidates?.[0]
      const chunks = cand?.groundingMetadata?.groundingChunks ?? []
      const domains: string[] = []
      for (const c of chunks) {
        const title = (c.web?.title ?? "").trim()
        const uri = c.web?.uri ?? ""
        // groundingChunks titles are usually the site domain; URIs are
        // Google redirect links, so prefer a domain-looking title.
        let domain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(title) ? title.toLowerCase() : ""
        if (!domain) {
          const m = uri.match(/^https?:\/\/([^/]+)/i)
          if (m && !/vertexaisearch|google\.com/i.test(m[1])) domain = m[1].replace(/^www\./, "")
        }
        if (domain && !domains.includes(domain)) domains.push(domain)
        if (domains.length >= 3) break
      }
      return domains
    } catch { return [] }
  }

  // Automatic card checks while listening. A light 1-second tick; the
  // real gates are nextCheckAt, enough new speech, and no request in
  // flight (all checked inside requestCard).
  setInterval(() => {
    const transcriptChanged = pruneTranscript()
    const cardsChanged = pruneCards()
    if (transcriptChanged || cardsChanged) pushState()
    if (cardsChanged) renderStatusLens()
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
    const beforeId = currentCardId
    expireCards()
    if (currentCardId !== beforeId || cardPages.length === 0) return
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


  // ---- Galaxy Watch button: tap = start/pause, long press = AI -------
  // G1_TOGGLE pauses without ending the session (transcript/cards kept
  // subject to auto-delete, resume continues); G1_AI is "Check now" now. If the
  // app is paused/not started, G1_AI starts/resumes listening first and
  // then asks straight away when there is speech to work from; with
  // nothing heard yet it just starts listening and says so on the lens.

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

  function aiNow(): string {
    if (thinking) {
      showLensFlash("● Thinking…")
      return "already thinking"
    }
    const wasListening = listening
    const resuming = paused
    if (!listening) startListening(resuming)
    if (!apiKey) {
      showLensFlash("No Gemini key yet")
      return wasListening ? "no Gemini key" : "started listening — no Gemini key"
    }
    if (!(newWords() > 0)) {
      showLensFlash("● Listening\nNothing new to check yet")
      return wasListening ? "nothing new to check yet" : "started listening — nothing new to check yet"
    }
    showLensFlash("● Checking…")
    void requestCard(true)
    return wasListening ? "check now" : (resuming ? "resumed + check now" : "started + check now")
  }

  function applyWatchCommand(command: WatchCommand): void {
    expireCards()
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    watchNote = command === "G1_TOGGLE" ? toggleListening() : aiNow()
    pushState()
  }

  function applyBezelCommand(command: BezelCommand): void {
    expireCards()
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
    const title = data.title ?? ""
    const content = data.content ?? ""
    const watchCommand = matchWatchCommand(title, content)
    const command = watchCommand ? null : matchBezelCommand(title, content)
    if (!watchCommand && !command) return // not ours: ignore, store nothing
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) {
      return // duplicate delivery of the same command
    }
    if (data.notificationId) {
      // Cap the dedupe set; old ids will not be redelivered.
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (watchCommand) {
      // Same ~250ms debounce as bezel paging, on its own clock so a
      // bezel turn just before a button press cannot swallow the press.
      if (now - lastWatchCommandAt < BEZEL_DEBOUNCE_MS) return
      lastWatchCommandAt = now
      applyWatchCommand(watchCommand)
    } else if (command) {
      if (now - lastBezelCommandAt < BEZEL_DEBOUNCE_MS) return
      lastBezelCommandAt = now
      applyBezelCommand(command)
    }
  })

  function showCard(id: number): void {
    expireCards()
    if (!cards.some((c) => c.id === id)) {
      pushState()
      renderStatusLens()
      return
    }
    currentCardId = id
    page = 0
    error = ""
    refreshCardPages()
    showCurrentCardOnLens()
    pushState()
    renderStatusLens()
  }

  // ---- glasses input ----------------------------------------------------
  // Controls are phone-based (Start/Stop, Check now, Show on lens):
  // on Charlie's G1, Mentra did not deliver temple taps to this miniapp
  // at all (diagnostic stayed "none yet"). These handlers are kept,
  // harmless, in case Mentra ever does deliver them:
  //   single tap  = next card page if there is one, otherwise toggle
  //                 listening on/off
  //   triple tap  = check now (force a check, if listening)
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
      pauseListening()
    } else {
      startListening(paused)
    }
  }

  session.input.onTouch((data) => {
    recordInput(data.kind)
    expireCards()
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
    expireCards()
    recordInput(data.pressType === "long" ? "button_long" : "button_short")
    if (data.pressType === "long") clearAll()
    else singleTapAction()
  })

  // ---- phone UI commands ------------------------------------------------

  ui.onOpen(() => {
    expireCards()
    pushState()
  })
  ui.on("request-state", () => {
    expireCards()
    pushState()
  })
  ui.on("start-listening", () => startListening(paused))
  ui.on("stop-listening", () => stopListening())
  ui.on("check-now", () => void requestCard(true))
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))
  ui.on("show-card", ({id}) => showCard(id))

  ui.on("save-settings", ({apiKey: newKey, model: newModel, intervalSec: newInterval, cardShowSec: newCardShow, lensDensity: newDensity, pace: newPace, liveWebCheck: newLive, transcriptRetentionMin: newRetention}) => {
    // An empty key field means "keep the stored key" so reopening Settings
    // and only changing the model never wipes the key.
    if (newKey.trim()) apiKey = newKey.trim()
    model = newModel.trim() || DEFAULT_MODEL
    if (ALLOWED_INTERVALS.includes(newInterval)) intervalSec = newInterval
    if (ALLOWED_CARD_SHOW.includes(newCardShow)) cardShowSec = newCardShow
    if (newDensity === "comfortable" || newDensity === "dense" || newDensity === "maximum") {
      lensDensity = newDensity
    }
    if (newPace === "fast" || newPace === "normal") pace = newPace
    if (typeof newLive === "boolean") { liveWebCheck = newLive; liveWebDisabledSession = false; liveWebNote = "" }
    if (ALLOWED_RETENTION_MIN.includes(newRetention)) transcriptRetentionMin = newRetention
    pruneTranscript()
    pruneCards()
    void session.storage
      .setMultiple({
        [STORAGE_KEYS.apiKey]: apiKey,
        [STORAGE_KEYS.model]: model,
        [STORAGE_KEYS.intervalSec]: String(intervalSec),
        [STORAGE_KEYS.cardShowSec]: String(cardShowSec),
        [STORAGE_KEYS.lensDensity]: lensDensity,
        [STORAGE_KEYS.pace]: pace,
        [STORAGE_KEYS.transcriptRetentionMin]: String(transcriptRetentionMin),
        [STORAGE_KEYS.legacyTranscript]: "",
        [STORAGE_KEYS.legacyCards]: "",
        [STORAGE_KEYS.liveWebCheck]: liveWebCheck ? "1" : "0",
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
  ui.on("clear-transcript", () => clearTranscript())
  ui.on("clear-cards", () => clearCards())

  ui.on("share-card", ({id}) => {
    expireCards()
    const card = cards.find((c) => c.id === id)
    if (!card) return
    void session.system
      .share({title: card.title, text: `${card.title}\n${card.body}`})
      .catch(() => undefined)
  })

  await hydrate()
})
