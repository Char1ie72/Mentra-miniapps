/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 */

export interface TranscriptLine {
  /** Unix ms when the final line arrived. */
  at: number
  text: string
  language?: string
}

export type Verdict =
  | "True"
  | "Mostly true"
  | "Mixed"
  | "Mostly false"
  | "False"
  | "Unverified opinion"

export interface InfoCard {
  id: number
  /** Unix ms when the card arrived. */
  at: number
  /** "Verdict: ..." line shown first on the lens. */
  title: string
  verdict: Verdict
  /** Claim / Confidence / Why / Other view / Sources lines. */
  body: string
  confidence?: "High" | "Medium" | "Low"
  claimType?: string
  /** Source domains when live web check actually grounded the card. */
  sources?: string[]
  grounded?: boolean
}

/** How much card text is packed onto each lens page (wrap width). */
export type LensDensity = "comfortable" | "dense" | "maximum"

export interface AppState {
  /** True only while the user has explicitly switched listening on. */
  listening: boolean
  /** True when a listening session is paused (watch button tap or
   *  phone): transcript/cards are kept (subject to auto-delete) and resuming continues it.
   *  False when idle or fully stopped. */
  paused: boolean
  /** True while a Gemini card request is in flight. */
  thinking: boolean
  lines: TranscriptLine[]
  interim: string
  /** Newest first, memory-only: cards auto-delete on the
   *  retention setting and are never persisted. */
  cards: InfoCard[]
  currentCardId: number | null
  error: string
  /** Short status note, e.g. "Nothing worth expanding yet." */
  notice: string
  /** True when a Gemini key is stored on the phone. The key itself is
   *  never sent back to the UI layer. */
  hasKey: boolean
  model: string
  /** Seconds between automatic card checks while listening. */
  intervalSec: number
  /** Seconds each card page stays on the lens before auto-advancing
   *  to the next page (card auto-hides after the last page). */
  cardShowSec: number
  /** Lens text density for card pages: comfortable (38 chars/line),
   *  dense (46, default) or maximum (52). */
  lensDensity: LensDensity
  pace: "fast" | "normal"
  /** Minutes heard words and cards are kept in memory only
   *  (0 = don't keep: heard words cleared after each card, a card
   *  kept only while on the lens). Never persisted. Default 10. */
  transcriptRetentionMin: number
  /** Live web check (Google Search grounding). Default OFF: not on
   *  Gemini free tier for Gemini 3 models; needs billing-enabled key. */
  liveWebCheck: boolean
  liveWebNote: string
  lastCheckResult: string
  lastCheckAt: number | null
  lastRawReply: string
  minNewWords: number
  /** True while the current card is actually showing on the lens
   *  (false once it has auto-hidden back to the listening indicator). */
  cardOnLens: boolean
  /** Gemini requests sent this session (free-tier usage counter). */
  requestCount: number
  /** New transcript words since the last card check. */
  newWords: number
  startedAt: number | null
  page: number
  pageCount: number
  /** Diagnostic: last raw glasses input kind, verbatim, or null. */
  lastInput: string | null
  lastInputAt: number | null
  /** Diagnostic: last Galaxy Watch bezel command accepted via the
   *  G1 Bezel phone companion's silent notifications, or null. */
  lastBezelCommand: "next" | "prev" | "top" | null
  lastBezelAt: number | null
  /** Bezel commands accepted this session (after dedupe/debounce). */
  bezelCount: number
  /** What the last bezel command did, e.g. "page 2/4" or
   *  "no card on lens". Empty until the first command. */
  bezelNote: string
  /** Diagnostic: last Galaxy Watch button command accepted via the
   *  G1 Bezel phone companion's silent notifications, or null.
   *  G1_TOGGLE = watch button tap, G1_AI = watch button long press. */
  lastWatchCommand: "G1_TOGGLE" | "G1_AI" | null
  lastWatchAt: number | null
  /** Watch button commands accepted this session (after dedupe/debounce). */
  watchCount: number
  /** What the last watch button command did. Empty until the first. */
  watchNote: string
  /** Whether Mentra has granted this miniapp notification access. */
  hasNotificationPermission: boolean
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  "start-listening": Record<string, never>
  "stop-listening": Record<string, never>
  "check-now": Record<string, never>
  "save-settings": {apiKey: string; model: string; intervalSec: number; cardShowSec: number; lensDensity: LensDensity; pace: "fast" | "normal"; liveWebCheck: boolean; transcriptRetentionMin: number}
  "clear-all": Record<string, never>
  /** Clear heard words now (cards are kept, subject to auto-delete). */
  "clear-transcript": Record<string, never>
  /** Clear cards now (listening/heard words untouched). */
  "clear-cards": Record<string, never>
  "show-card": {id: number}
  "share-card": {id: number}
  "next-page": Record<string, never>
  "prev-page": Record<string, never>

  // background → WebView
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
