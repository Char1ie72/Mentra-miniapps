/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 *
 * Privacy shape: pasted text and the notification diagnostic log live
 * only in background memory, auto-delete after the retention setting,
 * and are never persisted. Any text an old version saved is purged
 * on load. Only the retention setting itself is stored.
 */

export interface NotificationLogEntry {
  /** Unix ms when the notification arrived. */
  at: number
  /** Human app name reported by Mentra, e.g. "MacroDroid". */
  app: string
  /** Reverse-DNS package of the originating app. */
  packageName: string
  title: string
  content: string
  /** What the app did with it: "next" | "prev" | "top" | "toggle" | "ai" | "ignored" | "duplicate" | "debounced". */
  action: string
}

export interface AppState {
  /** Current lens page, 0-based. */
  page: number
  pageCount: number
  /** True when scrolling the user's pasted text instead of the sample. */
  usingCustomText: boolean
  /** The pasted text (so the UI box can show it). Empty = sample text.
   *  Memory-only; auto-deletes at customTextExpiresAt. */
  customText: string
  /** Unix ms when the pasted text auto-deletes, or null (sample text). */
  customTextExpiresAt: number | null
  /** Minutes pasted text/log are kept in memory only (0 = don't keep:
   *  deleted after a brief grace window). */
  historyRetentionMin: number
  /** Transient notice, e.g. pasted text auto-deleted. */
  notice: string
  /** True iff READ_NOTIFICATIONS is declared/granted for this miniapp. */
  hasNotificationPermission: boolean
  /** Total notifications seen this session. */
  notificationCount: number
  /** Scroll commands acted on this session. */
  commandCount: number
  /** Newest first, capped, memory-only, auto-deleted on the same
   *  retention clock. Diagnostic of what Mentra delivers. */
  recentNotifications: NotificationLogEntry[]
  /** Diagnostic: last raw glasses input kind, verbatim, or null. */
  lastInput: string | null
  lastInputAt: number | null
  /** Diagnostic: last watch command accepted (bezel or button). */
  lastWatchCommand: "next" | "prev" | "top" | "toggle" | "ai" | null
  lastWatchAt: number | null
  /** What the last watch command did, e.g. "page 2/5". */
  watchNote: string
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  "next-page": Record<string, never>
  "prev-page": Record<string, never>
  "top-page": Record<string, never>
  "set-text": {text: string}
  "use-sample": Record<string, never>
  "clear-log": Record<string, never>
  "save-settings": {historyRetentionMin: number}

  // background → WebView
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
