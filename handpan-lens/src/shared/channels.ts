/**
 * Typed channel registry — messages between the background JSContext
 * (lens display, watch commands) and the UI WebView (phone library).
 *
 * v1.1.0: no listening at all. The whole piece is shown on the lens
 * in one go; the bezel pages only when a piece needs more than one
 * screen. No microphone, no recording, no network, no API key. The
 * only stored data is the selected piece and settings, on the phone.
 */

export interface Settings {
  /** Automatically turn lens pages on a timer. Default off. */
  autoPage: boolean
  /** Seconds per page when auto-page is on. */
  autoPageSec: number
}

export interface Diagnostics {
  lastInput: string | null
  lastWatchCommand: string | null
  watchCount: number
  hasNotificationPermission: boolean
}

export interface AppState {
  pieceId: string
  /** Current lens page, 0-based. */
  page: number
  pageCount: number
  settings: Settings
  message: string
  diagnostics: Diagnostics
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  "select-piece": {pieceId: string}
  "next-piece": Record<string, never>
  "prev-piece": Record<string, never>
  "next-page": Record<string, never>
  "prev-page": Record<string, never>
  restart: Record<string, never>
  "update-settings": Partial<Settings>
  // background → WebView
  state: AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
