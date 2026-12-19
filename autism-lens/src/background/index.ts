/**
 * Autism Lens — background JSContext entry point.
 *
 * Communication support for a non-autistic wearer talking with autistic
 * people. ONLY while the wearer has explicitly switched listening on
 * (phone Start, or Galaxy Watch button tap), it transcribes the
 * conversation and, on a pause in speech, asks Gemini for one short
 * card: page 1 puts "They may mean:" and "Say:" together, ultra-short,
 * so the useful line lands first; deeper pages follow — "Why:" (the
 * specific cues behind the reading), an alternative exact phrasing,
 * "Avoid/watch:", a checking question and a confidence level. Watch button
 * long press (G1_AI) is "Help now" and forces a card; it never starts
 * listening by itself. Bezel turns page the card. The lens shows only
 * a listening/paused indicator or a card — no transcript, no tap
 * instructions. It never listens by default and never resumes alone.
 *
 * The prompt is deliberately respectful and non-stereotyping: never
 * diagnose, never claim certainty about feelings, take direct words at
 * face value first, treat individual differences and the wearer's
 * optional "What helps this person" profile as outweighing any general
 * idea, suggest checking with the person when unsure, and answer
 * possible distress with pause/space/fewer demands. Automatic checks
 * reply NO_CARD when the exchange already seems clear; Help now always
 * produces a best-effort card (with a checking question if unsure).
 *
 * Speed/recency (from Context Lens): only the latest ~90 seconds /
 * ~120 words are sent, Fast pace triggers on a 1.3s pause (Normal
 * 2.0s) with a 6-word threshold and an 11s minimum between automatic
 * requests on Fast, "thinking" replaces the old card immediately, and
 * a reply is dropped as stale if the conversation moved on while it
 * was being made. Requests time out at 15s and a 429 backs off.
 * Depth sits in the later pages, not in a slower first page.
 *
 * Privacy: heard words and cards live only in background memory and
 * auto-delete after the retention setting (default 10 minutes, or 2;
 * 0 = don't keep: heard words cleared after each card, a card kept
 * only while on the lens then deleted). Heard words are cleared on
 * Stop; neither is ever persisted, and any transcript/cards an old
 * version saved are purged on load. While listening, the latest
 * ~120 words (plus the optional profile, if set) are sent to Google's
 * Gemini API using the wearer's own API key (entered only in the
 * phone UI Settings, stored in session.storage, never bundled, never
 * sent back to the UI layer). Nothing is sent while paused. Sharing
 * a card is manual only.
 *
 * Galaxy Watch: the G1 Bezel phone companion posts silent
 * notifications titled G1_SCROLL_DOWN / G1_SCROLL_UP / G1_SCROLL_TOP
 * (bezel paging), G1_TOGGLE (button tap, start/pause — pausing keeps
 * the session) and G1_AI (button long press, Help now). This miniapp
 * reads phone notifications only to match those command titles —
 * other notifications are ignored, never stored, never shown, never
 * sent anywhere. Only the open miniapp receives them; deduped and
 * debounced like bezel paging.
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
const DEFAULT_CARD_SHOW_SEC = 10
const ALLOWED_CARD_SHOW = [8, 10, 15, 30]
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
const MIN_NEW_WORDS = 6
/** Words of recent transcript sent as context with each request. */
const CONTEXT_WORDS = 120
/** Only speech this recent is sent — older topics are dropped, not
 *  summarised, so a card cannot be about an exchange already left behind. */
const CONTEXT_WINDOW_MS = 90_000
/** Fast-pace minimum between automatic requests (free-tier guard). */
const FAST_MIN_REQUEST_MS = 11_000
/** A reply based on speech that ended longer ago than this is stale. */
const STALE_CARD_MS = 30_000
/** New words arriving during a request that mean the topic has moved on. */
const STALE_NEW_WORDS = 30
/** Fast pace: a card never sits on the lens longer than this in total
 *  (manual bezel/phone paging restarts the window). */
const FAST_CARD_MAX_SHOW_MS = 40_000
/** Fast pace: per-page cap, whatever the Settings value says. */
const FAST_PAGE_MAX_SEC = 9
/** Gemini requests time out here rather than hanging on "thinking". */
const REQUEST_TIMEOUT_MS = 15_000
/** The "What helps this person" profile is capped before sending. */
const PROFILE_MAX_CHARS = 600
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
  personProfile: "personProfile",
  // Legacy keys from versions that persisted heard words/cards.
  // Only ever overwritten with "" now, to purge old saves on load.
  legacyTranscript: "lastTranscript",
  legacyCards: "lastCards",
  legacyTranscriptAlt: "transcript",
  legacyCardsAlt: "cards",
  legacyHeardWords: "heardWords",
  legacyHistory: "history",
} as const

const CARD_PROMPT = `You help a non-autistic wearer communicate respectfully with an autistic person they are talking with, through smart glasses. The transcript may have recognition errors and does not say who spoke. You do not know which speaker is autistic and must not guess or attribute lines to anyone. Focus on the latest exchange and any possible misunderstanding either way: what the other person may mean or need, and how the wearer can phrase their own meaning clearly.

Hard rules:
- Never diagnose. Never say or imply anyone is or is not autistic, and never label behaviour as a symptom or trait.
- No certainty about feelings, thoughts or motives. Use may, might or could. Take direct words at face value first; do not invent hidden emotion, subtext or a "real" meaning behind plain words.
- Autistic people differ from each other. No stereotypes and no "autistic people always/never" claims. The person's own words, and the wearer's profile notes if given, outweigh any general idea.
- Only where the words give some evidence, consider possible needs such as: clearer or more literal wording, one thing at a time, processing time or a pause, predictability or warning of a change, a direct answer, an interest being shared as connection rather than needing correction, sensory or social overload, space or a break, or practical help. Do not assume any of these without evidence.
- If distress or overload is possible, the Say line offers a pause, space, fewer demands and a simple choice. Avoid crowding, touching, repeated questions, insisting on eye contact, or sudden changes. If anyone may be unsafe, put safety first in plain words.
- No manipulation: no tricking, pressuring, guilt, forced eye contact or social performance, or talking someone out of a clear no, stop or wish to leave. Respect it.
- Do not repeat sensitive private details from the transcript. Focus only on communication.
- Plain British English, short, calm and concrete. The Say line is exact words the wearer could say: one idea, no idiom, sarcasm or vague hint unless the profile says that is fine for this person.
- When unsure, say so: Medium or Low confidence, plus a checking question the wearer can ask the person directly. The person is the authority on their own meaning.

Reply in EXACTLY this format (plain text, no markdown, no extra lines):
MEAN: <what they may mean or need, plainly, max 14 words — this and SAY are read first, keep both ultra-short>
SAY: <one clear calm exact line to say next, max 16 words>
WHY: <deeper reading, 2 short sentences, max 45 words: the specific cues in the words (literal meaning, processing load, change/predictability, sensory or social load, interest, directness), what need they may point to, and what would confirm or rule it out. Specific to this exchange, no general lecture, no repeating MEAN>
ALT: <alternative exact phrasing if SAY does not fit or gets no response, max 18 words; different angle, e.g. offer a choice, write it down, or give time>
AVOID: <what to avoid or watch for right now, max 22 words, naming the specific risk in this exchange>
CHECK: <checking question to ask them, max 16 words; required if confidence is Medium or Low, otherwise write —>
CONFIDENCE: High|Medium|Low — <short reason>
{PROFILE}
Previous card meanings (do not repeat the same advice unless the situation has changed):
{PREVIOUS}
{MODE}
Recent speech (latest last):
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
  let pace: "fast" | "normal" = "fast"
  let personProfile = ""
  let transcriptRetentionMin = DEFAULT_RETENTION_MIN
  let pauseTimer: ReturnType<typeof setTimeout> | null = null
  let lastRequestAt = 0
  let cardShowSec = DEFAULT_CARD_SHOW_SEC
  let lensDensity: LensDensity = DEFAULT_DENSITY
  /** True only while a card is within its on-lens display window. */
  let cardOnLens = false
  let cardShownAt = 0
  /** After a 429, no request (even Help now) until this time. */
  let rateLimitUntil = 0
  let cardPageTimer: ReturnType<typeof setTimeout> | null = null
  let requestCount = 0
  let lastCheckResult = "Not checked yet"
  let lastCheckAt: number | null = null
  let lastRawReply = ""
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
  /** Bumped on Start/Stop so a request still in flight when listening
   *  stops is discarded instead of landing after the session ended. */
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


  function currentCard(): InfoCard | null {
    return cards.find((c) => c.id === currentCardId) ?? null
  }

  function lensWidth(): number {
    return DENSITY_WIDTHS[lensDensity]
  }

  function refreshCardPages(): void {
    const card = currentCard()
    if (!card) {
      cardPages = []
    } else {
      // Page 1 is the fast page: meaning AND the line to say together,
      // ultra-short, so the wearer can act without paging. Depth follows:
      // Why (cues/reasoning), alternative phrasing + avoid/watch, then
      // checking question + confidence. Each section starts fresh on
      // the 5-line wall; long sections paginate within themselves.
      const sections = [
        `They may mean: ${card.mean}\nSay: ${card.say}`,
        card.why ? `Why:\n${card.why}` : "",
        [
          card.alt ? `Also could say: ${card.alt}` : "",
          `Avoid/watch:\n${card.avoid}`,
        ].filter(Boolean).join("\n"),
        [
          card.check ? `Check: ${card.check}` : "",
          `Confidence: ${card.confidence}`,
        ].filter(Boolean).join("\n"),
      ].filter(Boolean)
      cardPages = sections.flatMap((s) =>
        paginate(s, lensWidth(), LENS_LINES_PER_PAGE),
      )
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
      cardShownAt = 0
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
      cards,
      currentCardId,
      error,
      notice,
      hasKey: apiKey.length > 0,
      model,
      personProfile,
      intervalSec,
      pace,
      transcriptRetentionMin,
      cardShowSec,
      lensDensity,
      cardOnLens,
      requestCount,
      lastCheckResult,
      lastCheckAt,
      lastRawReply,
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
    const header = `Autism Lens · ${listening ? "listening" : "paused"}`
    if (lensFlash) {
      renderLens(header, lensFlash)
      return
    }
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
      renderLens(header, thinking ? "● thinking…" : !apiKey ? "● listening\nNo Gemini key yet — add it in Autism Lens Settings on your phone" : `● listening · ${newWords()}/${MIN_NEW_WORDS} words`)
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
    const pageSec = pace === "fast" ? Math.min(cardShowSec, FAST_PAGE_MAX_SEC) : cardShowSec
    let delayMs = (pageSec + extraSec) * 1000
    if (pace === "fast" && cardShownAt > 0) {
      // Hard total cap: however many pages, the card leaves the lens
      // within ~30s so it cannot still be advising on an old exchange.
      const remaining = cardShownAt + FAST_CARD_MAX_SHOW_MS - Date.now()
      if (remaining <= 0) {
        hideCardFromLens()
        pushState()
        renderStatusLens()
        return
      }
      delayMs = Math.min(delayMs, remaining)
    }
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
      delayMs,
    )
  }

  /** Put the current card on the lens and (re)start its page timer. */
  function showCurrentCardOnLens(extraSec = 0): void {
    if (!currentCard() || cardPages.length === 0) return
    clearLensFlash()
    // Manual paging (extraSec) restarts the fast-pace total window:
    // the wearer asked for this page, so give them time to read it.
    if (!cardOnLens || extraSec > 0) cardShownAt = Date.now()
    cardOnLens = true
    armCardPageTimer(extraSec)
  }

  function hideCardFromLens(): void {
    cancelCardPageTimer()
    cardOnLens = false
    cardShownAt = 0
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
        [STORAGE_KEYS.legacyTranscriptAlt]: "",
        [STORAGE_KEYS.legacyCardsAlt]: "",
        [STORAGE_KEYS.legacyHeardWords]: "",
        [STORAGE_KEYS.legacyHistory]: "",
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
      personProfile = (stored[STORAGE_KEYS.personProfile] ?? "").slice(0, PROFILE_MAX_CHARS)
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
    cardOnLens = false
    cardShownAt = 0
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
   * after a pause) the paused session continues: transcript, covered
   * words, cards (subject to auto-delete) and start time are kept. Without it, a
   * fresh session starts and nothing heard before is carried over.
   * Listening only ever starts from an explicit phone/watch action.
   */
  function startListening(resume = false): void {
    if (listening) return
    listening = true
    paused = false
    listeningSession += 1
    if (!resume) {
      lines = []
      coveredWords = 0
      startedAt = Date.now()
      lastHeardAt = null
    }
    interim = ""
    error = ""
    notice = ""
    hideCardFromLens()
    nextCheckAt = Date.now() + (pace === "fast" ? 1500 : intervalSec * 1000)
    lastCheckResult = apiKey
      ? resume
        ? "Resumed — waiting for speech"
        : `Waiting for speech (0/${MIN_NEW_WORDS} words)`
      : "No Gemini key saved — paste it in Settings below"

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
        lastHeardAt = Date.now()
        if (!thinking) {
          lastCheckResult = newWords() >= MIN_NEW_WORDS ? "Enough speech heard — checking shortly" : `Waiting for more speech (${newWords()}/${MIN_NEW_WORDS} words)`
          lastCheckAt = Date.now()
        }
        pushState()
        if (!cardOnLens && !error) renderStatusLens()
        // Pause trigger: a short pause after speech is the moment a
        // card can still help. Fast 1.3s / Normal 2.0s, with the
        // minimum-interval and backoff gates inside requestCard.
        if (pauseTimer) clearTimeout(pauseTimer)
        pauseTimer = setTimeout(() => {
          pauseTimer = null
          if (listening && !thinking && newWords() >= MIN_NEW_WORDS) void requestCard(false)
        }, pace === "fast" ? 1300 : 2000)
        // Heard words never go on the lens or the phone UI: they stay
        // in background memory until Stop clears them.
      } else {
        interim = text
      }
    })

    pushState()
    renderStatusLens()
  }

  /**
   * Pause (watch button tap): stop hearing, but keep the session —
   * transcript and cards (subject to auto-delete) stay, and resuming
   * continues where it
   * left off. A request still in flight is discarded. Nothing is sent
   * to Gemini while paused, and it never resumes by itself.
   */
  function pauseListening(): void {
    if (!listening) return
    listening = false
    paused = true
    listeningSession += 1
    if (pauseTimer) {
      clearTimeout(pauseTimer)
      pauseTimer = null
    }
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

  /** Full stop (phone Stop): the transcript does not outlive it. */
  function stopListening(): void {
    if (!listening && !paused) return
    listening = false
    paused = false
    listeningSession += 1
    if (pauseTimer) {
      clearTimeout(pauseTimer)
      pauseTimer = null
    }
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
    const cutoff = Date.now() - CONTEXT_WINDOW_MS
    const recent = lines.filter((l) => l.at >= cutoff)
    // If the window is somehow empty (all lines just aged out), fall
    // back to the newest line only — never resurrect an old topic.
    const use = recent.length > 0 ? recent : lines.slice(-1)
    const words = use.map((l) => l.text).join(" ").split(/\s+/).filter(Boolean)
    return words.slice(-CONTEXT_WORDS).join(" ")
  }

  /**
   * Ask Gemini for one help card. `force` ("Help now" — phone button,
   * watch long press, triple tap if delivered) skips the minimum-words
   * threshold and always produces a best-effort card, as long as
   * something has been heard and listening is on. It never starts
   * listening. Automatic checks may reply NO_CARD when the exchange
   * already seems clear.
   */
  async function requestCard(force: boolean): Promise<void> {
    expireCards()
    if (!listening || thinking) return
    if (Date.now() < rateLimitUntil) {
      // 429 backoff applies to Help now too: retrying at once would
      // only fail again and burn free-tier allowance.
      if (force) {
        notice = "Gemini rate limit — backing off briefly, then checks resume by themselves."
        lastCheckResult = "Help now held by rate-limit backoff"
        lastCheckAt = Date.now()
        pushState()
        renderStatusLens()
      }
      return
    }
    if (force && interim.trim()) {
      // Help now mid-utterance: use the latest interim words too, so
      // the card is about what was just said, not the line before it.
      const last = lines[lines.length - 1]
      if (!last || last.text !== interim.trim()) {
        lines.push({at: Date.now(), text: interim.trim()})
      }
      interim = ""
      lastHeardAt = Date.now()
    }
    if (totalWords() === 0) {
      if (force) {
        notice = "Nothing heard yet — give it a few seconds of conversation first."
        lastCheckResult = "Help now tapped, but nothing heard yet"
        lastCheckAt = Date.now()
        pushState()
      }
      return
    }
    if (!force && newWords() < MIN_NEW_WORDS) return
    if (!force && Date.now() < nextCheckAt) return
    if (!force && Date.now() - lastRequestAt < (pace === "fast" ? FAST_MIN_REQUEST_MS : intervalSec * 1000)) return

    if (!apiKey) {
      error =
        "No Gemini API key saved yet. Paste your free key in Settings in the phone app — listening continues, but no cards until then."
      lastCheckResult = "No Gemini key saved — paste it in Settings below"
      lastCheckAt = Date.now()
      nextCheckAt = Date.now() + 15000
      if (transcriptRetentionMin === 0) hideCardFromLens()
      pushState()
      renderStatusLens()
      return
    }

    thinking = true
    // Thinking replaces the old card on the lens immediately, so
    // advice about a previous exchange never sits there while a new
    // card is made (under "don't keep" that also deletes it).
    hideCardFromLens()
    clearLensFlash()
    const myRequest = ++requestSeq
    lastRequestAt = Date.now()
    lastCheckResult = force ? "Asking Gemini for help now…" : "Asking Gemini…"
    lastCheckAt = Date.now()
    error = ""
    notice = ""
    pushState()
    renderStatusLens()

    const previous = cards
      .slice(0, 6)
      .map((c) => `- ${c.mean}`)
      .join("\n")
    const profileBlock = personProfile.trim()
      ? `\nWhat helps this person (the wearer's own notes — follow these over general assumptions, do not quote them back):\n${personProfile.trim().slice(0, PROFILE_MAX_CHARS)}\n`
      : ""
    const modeBlock = force
      ? "HELP NOW: the wearer has asked for help with this exchange. Always produce a card, best effort from what was heard — never reply NO_CARD. If unsure, use Low confidence and a checking question."
      : "Automatic check: if the exchange already seems clear and going fine, with no misunderstanding or unmet need evident, reply exactly NO_CARD and nothing else. Do not manufacture a problem."
    const prompt =
      CARD_PROMPT
        .replace("{PROFILE}", profileBlock)
        .replace("{PREVIOUS}", previous || "- (none yet)")
        .replace("{MODE}", modeBlock) +
      recentContext()
    const wordsAtRequest = totalWords()
    const sessionAtRequest = listeningSession
    const speechEndedAt = lines.length > 0 ? lines[lines.length - 1].at : Date.now()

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
          generationConfig: {temperature: 0.2, maxOutputTokens: 350},
        }),
      })
      // The background JSContext may not support AbortController reliably,
      // so race the request against a plain timer instead.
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
      if (sessionAtRequest !== listeningSession || !listening) {
        // Listening stopped while this was in flight: the session's
        // transcript is gone, so the card goes with it.
        return
      }
      const text = extractGeminiText(parsed).trim()
      lastRawReply = text.replace(/\s+/g, " ").slice(0, 120)
      // Stale check: if the reply took so long, or so much new speech
      // arrived while waiting, that this card advises on an exchange
      // already left behind, drop it and check the current exchange
      // instead of showing late advice. (Help now is exempt from the
      // speech-age half only if nothing new was said — the moved-on
      // words test still applies, since the moment has passed.)
      const movedOnWords = Math.max(0, totalWords() - wordsAtRequest)
      if (
        text &&
        !/^NO_CARD[.!]?$/i.test(text) &&
        (movedOnWords >= STALE_NEW_WORDS ||
          (!force && Date.now() - speechEndedAt > STALE_CARD_MS))
      ) {
        coveredWords = wordsAtRequest
        pruneTranscript()
        lastCheckResult = "Skipped a stale card — conversation had moved on"
        lastCheckAt = Date.now()
        notice = "Skipped a card that arrived too late — checking the current exchange."
        nextCheckAt = Date.now() // current exchange gets checked straight away
        lastRequestAt = Date.now() - FAST_MIN_REQUEST_MS // bypass min-interval for the replacement
        return
      }
      // Whatever Gemini decided, this stretch of speech is now covered.
      coveredWords = wordsAtRequest
      pruneTranscript()
      nextCheckAt = Date.now() + (pace === "fast" ? FAST_MIN_REQUEST_MS : intervalSec * 1000)
      lastCheckAt = Date.now()

      if (!text && !force) {
        lastCheckResult = "Gemini returned an empty reply — will try again"
        notice = "Gemini returned an empty reply — still listening."
      } else if (/^NO_CARD[.!]?$/i.test(text) && !force) {
        lastCheckResult = "Checked — exchange seemed clear, no card shown"
        notice = "Exchange seemed clear — no card. Still listening; Help now forces a card."
      } else {
        // Help now never abstains: an empty/NO_CARD reply becomes a
        // calm checking card rather than nothing on the lens.
        const card = !text || /^NO_CARD[.!]?$/i.test(text) ? fallbackCard() : parseCard(text)
        lastCheckResult =
          card.confidence.startsWith("Low") && (!text || /^NO_CARD[.!]?$/i.test(text))
            ? "Help card shown (checking question — not enough clear speech to read)"
            : "Help card shown on lens"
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
      // Back off instead of hammering: after a 429, wait at least
      // ~30s (Fast) or twice the interval (Normal) before any retry.
      if (httpStatus === 429) {
        rateLimitUntil = Date.now() + (pace === "fast" ? 30_000 : intervalSec * 2000)
        nextCheckAt = rateLimitUntil
      } else {
        nextCheckAt = Date.now() + (pace === "fast" ? FAST_MIN_REQUEST_MS : intervalSec * 1000)
      }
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

  /** Calm generic card for Help now when Gemini abstains or the
   *  speech was too unclear to read: check with the person directly. */
  function fallbackCard(): InfoCard {
    const mean = "Not clear yet — checking directly is safest."
    const say = "I want to understand. Could you tell me what would help right now?"
    const why = "The speech was too unclear to read reliably, so any guess could add pressure or a wrong assumption. Asking directly, one simple choice at a time, lets them say what they need."
    const alt = "We can pause, or keep going. Which is better for you?"
    const avoid = "Guessing, several questions at once, or pressing for an answer."
    const check = "Would a pause help, or shall we keep going?"
    const confidence = "Low — not enough clear speech to read"
    return {
      id: nextCardId++,
      at: Date.now(),
      title: `They may mean: ${mean}`,
      mean,
      say,
      why,
      alt,
      avoid,
      check,
      confidence,
      body: [`Say: ${say}`, `Why: ${why}`, `Also could say: ${alt}`, `Avoid/watch: ${avoid}`, `Check: ${check}`, `Confidence: ${confidence}`].join("\n"),
    }
  }

  function parseCard(text: string): InfoCard {
    const cleaned = text
      .split("\n")
      .map((l) => l.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim())
      .filter(Boolean)
    const field = (labels: string[]): string => {
      for (const label of labels) {
        const line = cleaned.find((l) => l.toUpperCase().startsWith(label + ":"))
        if (line) return line.slice(label.length + 1).trim()
      }
      return ""
    }
    let mean = field(["MEAN", "MEANING", "THEY MAY MEAN"])
    let say = field(["SAY"]).replace(/^["\u201c]|["\u201d]$/g, "").trim()
    let why = field(["WHY", "DETAIL", "BECAUSE"])
    let alt = field(["ALT", "ALSO COULD SAY", "ALTERNATIVE"]).replace(/^["\u201c]|["\u201d]$/g, "").trim()
    let avoid = field(["AVOID/WATCH", "AVOID", "WATCH"])
    let check = field(["CHECK", "ASK"])
    let confidence = field(["CONFIDENCE"])
    if (/^[\u2014\u2013\-.]$/.test(check) || /^none\.?$/i.test(check)) check = ""
    if (!mean || !say) {
      // Tolerant fallback: plain lines become meaning, then line to say.
      const plain = cleaned.filter(
        (l) => !/^(MEAN|MEANING|THEY MAY MEAN|SAY|WHY|DETAIL|BECAUSE|ALT|ALSO COULD SAY|ALTERNATIVE|AVOID|WATCH|CHECK|ASK|CONFIDENCE)\b[^:]*:/i.test(l) && !/^NO_CARD/i.test(l),
      )
      if (!mean && plain.length > 0) mean = plain[0]
      if (!say && plain.length > 1) say = plain[1]
    }
    if (!mean) mean = "Not clear yet — checking directly is safest."
    if (!say) say = "I want to understand. Could you tell me what would help right now?"
    if (!why) why = "Not enough clear cues to explain further — treat the reading above as a possibility and check it with them."
    if (!alt) alt = "We can pause, or keep going. Which is better for you?"
    if (!avoid) avoid = "Guessing or asking several questions at once."
    if (!confidence) confidence = "Low — not stated"
    // A checking question is required whenever the reading is unsure.
    if (!check && /^(medium|low)\b/i.test(confidence)) check = "Have I understood that right?"
    const body = [
      `Say: ${say}`,
      why ? `Why: ${why}` : "",
      alt ? `Also could say: ${alt}` : "",
      `Avoid/watch: ${avoid}`,
      check ? `Check: ${check}` : "",
      `Confidence: ${confidence}`,
    ].filter(Boolean).join("\n")
    return {
      id: nextCardId++,
      at: Date.now(),
      title: `They may mean: ${mean}`,
      mean,
      say,
      why,
      alt,
      avoid,
      check,
      confidence,
      body,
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

  // Automatic checks while listening, plus retention pruning. A light
  // 1-second tick; the real gates are nextCheckAt, enough new speech,
  // the minimum interval, rate-limit backoff and no request in flight
  // (all checked inside requestCard).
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
  // subject to auto-delete, resume continues); G1_AI is "Help now".
  // Help now only works while listening — it never starts listening by
  // itself, so listening still begins only with an explicit tap.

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
    if (!listening) {
      showLensFlash("○ Start listening first")
      return "not listening — Help now does not start listening"
    }
    if (thinking) {
      showLensFlash("● Thinking…")
      return "already thinking"
    }
    if (!apiKey) {
      showLensFlash("No Gemini key yet")
      return "no Gemini key"
    }
    if (!(totalWords() > 0) && !interim.trim()) {
      showLensFlash("● Listening\nNothing heard yet")
      return "nothing heard yet"
    }
    showLensFlash("● Help now…")
    void requestCard(true)
    return "help now"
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
  // Controls are phone/watch-based (Start/Stop, Help now, Show on lens):
  // on Charlie's G1, Mentra did not deliver temple taps to this miniapp
  // at all (diagnostic stayed "none yet"). These handlers are kept,
  // harmless, in case Mentra ever does deliver them:
  //   single tap  = next card page if there is one, otherwise toggle
  //                 listening on/off
  //   triple tap  = help now (force a card, only if listening)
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
  ui.on("help-now", () => void requestCard(true))
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))
  ui.on("show-card", ({id}) => showCard(id))

  ui.on("save-settings", ({apiKey: newKey, model: newModel, personProfile: newProfile, intervalSec: newInterval, cardShowSec: newCardShow, lensDensity: newDensity, pace: newPace, transcriptRetentionMin: newRetention}) => {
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
    if (ALLOWED_RETENTION_MIN.includes(newRetention)) transcriptRetentionMin = newRetention
    // Unlike the key, a blank profile means "clear it" — it is the
    // wearer's own text, shown back in Settings for editing.
    personProfile = (newProfile ?? "").trim().slice(0, PROFILE_MAX_CHARS)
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
        [STORAGE_KEYS.personProfile]: personProfile,
        [STORAGE_KEYS.legacyTranscript]: "",
        [STORAGE_KEYS.legacyCards]: "",
        [STORAGE_KEYS.legacyTranscriptAlt]: "",
        [STORAGE_KEYS.legacyCardsAlt]: "",
        [STORAGE_KEYS.legacyHeardWords]: "",
        [STORAGE_KEYS.legacyHistory]: "",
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
