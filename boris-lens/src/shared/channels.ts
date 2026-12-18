/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 *
 * Privacy shape: Q&A history (exchanges) lives only in background
 * memory, auto-deletes after the retention setting, and is never
 * persisted. Any history an old version saved is purged on load.
 */

export interface Exchange {
  id: number
  /** Unix ms when the answer arrived (or question asked, on error). */
  at: number
  question: string
  answer: string
}

/** How much answer text is packed onto each lens page (wrap width). */
export type LensDensity = "comfortable" | "dense" | "maximum"

export interface AppState {
  listening: boolean
  /** Only respond to speech starting with "Hey Boris" (default on). */
  wakeWordRequired: boolean
  /** waiting = say Hey Boris; armed = wake heard, collecting question;
   *  followup = brief window to ask again without the wake word;
   *  off = wake word not required. */
  wakeState: "waiting" | "armed" | "followup" | "off"
  /** Non-wake utterances ignored this session (count only, never stored). */
  ignoredCount: number
  thinking: boolean
  /** Speech heard for the current question, not yet sent. Phone-UI only. */
  pendingQuestion: string
  interim: string
  /** Newest first. */
  exchanges: Exchange[]
  currentExchangeId: number | null
  error: string
  notice: string
  hasKey: boolean
  model: string
  /** Minutes Q&A history is kept in memory only (0 = don't keep:
   *  cleared once each answer has been shown). Never persisted.
   *  Default 10. */
  historyRetentionMin: number
  cardShowSec: number
  lensDensity: LensDensity
  answerOnLens: boolean
  requestCount: number
  startedAt: number | null
  page: number
  pageCount: number
  lastInput: string | null
  lastInputAt: number | null
  lastWatchCommand: "next" | "prev" | "top" | "toggle" | "ai" | null
  lastWatchAt: number | null
  watchCount: number
  watchNote: string
  hasNotificationPermission: boolean
}

export interface Channels {
  "request-state": Record<string, never>
  "start-listening": Record<string, never>
  "stop-listening": Record<string, never>
  "ask-text": {question: string}
  "save-settings": {apiKey: string; model: string; cardShowSec: number; lensDensity: LensDensity; wakeWordRequired: boolean; historyRetentionMin: number}
  "clear-all": Record<string, never>
  /** Clear Q&A history now (listening and any in-flight question
   *  are left untouched). */
  "clear-history": Record<string, never>
  "show-exchange": {id: number}
  "share-exchange": {id: number}
  "next-page": Record<string, never>
  "prev-page": Record<string, never>
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
