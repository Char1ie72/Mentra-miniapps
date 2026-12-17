/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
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
  cardShowSec: number
  lensDensity: LensDensity
  answerOnLens: boolean
  requestCount: number
  startedAt: number | null
  page: number
  pageCount: number
  lastInput: string | null
  lastInputAt: number | null
  lastBezelCommand: "next" | "prev" | "top" | null
  lastBezelAt: number | null
  bezelCount: number
  bezelNote: string
  hasNotificationPermission: boolean
}

export interface Channels {
  "request-state": Record<string, never>
  "start-listening": Record<string, never>
  "stop-listening": Record<string, never>
  "ask-text": {question: string}
  "save-settings": {apiKey: string; model: string; cardShowSec: number; lensDensity: LensDensity}
  "clear-all": Record<string, never>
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
