/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 *
 * Privacy shape: there is deliberately no transcript in AppState. Heard
 * words live only in background memory for the current listening session,
 * are cleared on Stop, and are never shown on the lens or phone. Cards are
 * memory-only too and auto-delete on the same retention setting. The only
 * conversation-related text in AppState is the wearer's own optional
 * "What helps this person" profile, which they typed in Settings.
 */

export interface InfoCard {
  id: number
  /** Unix ms when the card arrived. */
  at: number
  /** "They may mean: ..." line, shown first on the lens and phone. */
  title: string
  /** Plain likely meaning or need (lens page 1, with Say). A
   *  possibility, never a claim about what the person feels. */
  mean: string
  /** One clear, calm, exact line the wearer could say (lens page 1,
   *  with the meaning, so it can be used without paging). */
  say: string
  /** Deeper reading: specific cues and what would confirm/rule out
   *  the interpretation (lens page 2). */
  why: string
  /** Alternative exact phrasing if Say does not fit (lens page 3). */
  alt: string
  /** What to avoid, or watch for, right now (lens page 3). */
  avoid: string
  /** Checking question to ask the person when unsure (lens page 3).
   *  Empty when the reading is confident enough not to need one. */
  check: string
  /** "High|Medium|Low — short reason" (last lens page). */
  confidence: string
  /** Say/Why/Alt/Avoid/Check/Confidence lines, pre-formatted for the phone
   *  history and sharing (the title carries the meaning line). */
  body: string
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
  /** Help cards only, newest first, memory-only: they
   *  auto-delete on the retention setting and are never persisted. */
  cards: InfoCard[]
  currentCardId: number | null
  error: string
  /** Short status note, e.g. "Exchange seemed clear — no card." */
  notice: string
  /** True when a Gemini key is stored on the phone. The key itself is
   *  never sent back to the UI layer. */
  hasKey: boolean
  model: string
  /** Optional free-text profile the wearer typed ("What helps this
   *  person"); included in each card request. Stored on the phone. */
  personProfile: string
  /** Seconds between automatic checks on Normal pace while listening. */
  intervalSec: number
  pace: "fast" | "normal"
  /** Minutes heard words and cards are kept in memory only
   *  (0 = don't keep: heard words cleared after each card, a card
   *  kept only while on the lens). Never persisted. Default 10. */
  transcriptRetentionMin: number
  /** Seconds each card page stays on the lens before auto-advancing
   *  to the next page (card auto-hides after the last page). */
  cardShowSec: number
  /** Lens text density for card pages: comfortable (38 chars/line),
   *  dense (46, default) or maximum (52). */
  lensDensity: LensDensity
  /** True while the current card is actually showing on the lens
   *  (false once it has auto-hidden back to the listening indicator). */
  cardOnLens: boolean
  /** Gemini requests sent this session (free-tier usage counter). */
  requestCount: number
  /** Diagnostic: what the last check decided, and why. */
  lastCheckResult: string
  lastCheckAt: number | null
  /** Diagnostic: first 120 chars of last raw Gemini reply. */
  lastRawReply: string
  heardWords: number
  /** Diagnostic: when speech was last heard (never the words). */
  lastHeardAt: number | null
  minNewWords: number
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
  /** What the last bezel command did, e.g. "page 2/3" or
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
  /** Force a help card straight away ("Help now"). Listening only:
   *  it never starts listening by itself. */
  "help-now": Record<string, never>
  "save-settings": {apiKey: string; model: string; personProfile: string; intervalSec: number; cardShowSec: number; lensDensity: LensDensity; pace: "fast" | "normal"; transcriptRetentionMin: number}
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
