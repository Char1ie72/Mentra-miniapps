/**
 * Typed channel registry — messages between the background JSContext
 * (glasses logic) and the UI WebView (phone screen).
 *
 * Privacy shape: heard words, questions and answers exist only in
 * background memory and auto-delete on the retention setting
 * (default 10 minutes; 2 minutes / don't-keep options), and are
 * cleared on Stop. The last heard words / question / answer are
 * shown on the phone only as diagnostics, subject to the same
 * auto-delete — never saved, never on the lens except the answer
 * itself and a short question echo. Only the Gemini key and
 * settings are stored, on the phone.
 */

export interface AnswerCard {
  id: number
  /** Unix ms when the answer landed on the lens. */
  at: number
  question: string
  answer: string
  confidence: "sure" | "likely" | "guess"
  /** Question detected -> answer shown, milliseconds. */
  latencyMs: number
}

export type LensDensity = "comfortable" | "dense" | "maximum"

export interface AppState {
  listening: boolean
  paused: boolean
  /** True while a Gemini answer request is in flight. */
  thinking: boolean
  answers: AnswerCard[]
  currentAnswerId: number | null
  answerOnLens: boolean
  error: string
  notice: string
  hasKey: boolean
  model: string
  /** Minutes heard words/questions/answers are kept in memory only
   *  (0 = don't keep). Default 10. Never persisted. */
  retentionMin: number
  /** Seconds an answer stays on the lens before auto-hiding. */
  answerHoldSec: number
  /** Pause after speech (ms) before a question is answered. */
  pauseMs: number
  lensDensity: LensDensity
  /** Gemini requests sent this session (free-tier counter). */
  requestCount: number
  /** Diagnostic: what the last decision was, and why. */
  lastDecision: string
  lastDecisionAt: number | null
  /** Diagnostic: latest heard words (phone only, auto-deletes). */
  lastHeardText: string
  lastHeardAt: number | null
  /** Diagnostic: last question sent to Gemini. */
  lastQuestion: string
  /** Diagnostic: last answer shown. */
  lastAnswer: string
  /** Diagnostic: question detected -> answer shown, ms. */
  lastLatencyMs: number | null
  /** Diagnostic: last error, verbatim-ish. */
  lastError: string
  startedAt: number | null
  page: number
  pageCount: number
  lastInput: string | null
  lastInputAt: number | null
  lastBezelCommand: "next" | "prev" | "top" | null
  lastBezelAt: number | null
  bezelCount: number
  bezelNote: string
  lastWatchCommand: "G1_TOGGLE" | "G1_AI" | null
  lastWatchAt: number | null
  watchCount: number
  watchNote: string
  hasNotificationPermission: boolean
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  "start-listening": Record<string, never>
  "stop-listening": Record<string, never>
  /** Answer now: force an answer from the latest heard words.
   *  Listening only — never starts listening by itself. */
  "answer-now": Record<string, never>
  "save-settings": {
    apiKey: string
    model: string
    retentionMin: number
    answerHoldSec: number
    pauseMs: number
    lensDensity: LensDensity
  }
  "clear-all": Record<string, never>
  "clear-heard": Record<string, never>
  "show-answer": {id: number}
  "next-page": Record<string, never>
  "prev-page": Record<string, never>

  // background → WebView
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
