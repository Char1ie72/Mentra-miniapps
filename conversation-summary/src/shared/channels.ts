/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 */

export type AppStatus =
  | "idle"
  | "listening"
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
  error: string
  /** True when a Gemini key is stored on the phone. The key itself is
   *  never sent back to the UI layer. */
  hasKey: boolean
  model: string
  startedAt: number | null
  page: number
  pageCount: number
  /** Diagnostic: last raw glasses input kind, verbatim, or null. */
  lastInput: string | null
  lastInputAt: number | null
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  "start-listening": Record<string, never>
  "stop-and-summarise": Record<string, never>
  "summarise-again": Record<string, never>
  "save-settings": {apiKey: string; model: string}
  "clear-all": Record<string, never>
  "share-summary": Record<string, never>
  "copy-summary": Record<string, never>
  "next-page": Record<string, never>
  "prev-page": Record<string, never>

  // background → WebView
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
