/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 */

export type AppStatus =
  | "idle"
  | "listening"
  /** Paused via watch button tap / phone: transcript kept, resume
   *  continues the same conversation; not ended, not summarised. */
  | "paused"
  | "summarising"
  | "done"
  | "error"

export interface TranscriptLine {
  /** Unix ms when the final line arrived. */
  at: number
  text: string
  language?: string
}

export interface AppState {
  status: AppStatus
  lines: TranscriptLine[]
  interim: string
  summary: string
  /** Interim summary from a watch long press (G1_AI) while the
   *  conversation continues; empty until first requested. */
  interimSummary: string
  error: string
  /** True when a Gemini key is stored on the phone. The key itself is
   *  never sent back to the UI layer. */
  hasKey: boolean
  model: string
  /** Minutes heard words are kept in memory after the conversation
   *  ends, then auto-deleted. 10 (default), 2, or 0 = don't keep
   *  (deleted right after the summary is made, or on ending without
   *  one). Never pruned mid-session. Summary cards follow the same
   *  setting from when each summary is made; 0 gives a summary a
   *  2-minute viewing window to read/copy/share before it deletes. */
  transcriptRetentionMin: number
  /** Unix ms when the ended transcript will auto-delete, or null
   *  while a session is live / nothing is awaiting deletion. */
  transcriptDeleteAt: number | null
  /** Unix ms when the final summary card will auto-delete, or null. */
  summaryDeleteAt: number | null
  /** Unix ms when the interim summary card will auto-delete, or null. */
  interimSummaryDeleteAt: number | null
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
   *  "no summary on lens". Empty until the first command. */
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
  "stop-and-summarise": Record<string, never>
  "summarise-again": Record<string, never>
  "save-settings": {apiKey: string; model: string; transcriptRetentionMin: number}
  "clear-all": Record<string, never>
  /** Clear heard words now; summary cards are kept until their timer. */
  "clear-transcript": Record<string, never>
  /** Clear summary cards (final + interim) now; heard words kept. */
  "clear-summary": Record<string, never>
  "share-summary": Record<string, never>
  "copy-summary": Record<string, never>
  "share-interim-summary": Record<string, never>
  "copy-interim-summary": Record<string, never>
  "next-page": Record<string, never>
  "prev-page": Record<string, never>

  // background → WebView
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
