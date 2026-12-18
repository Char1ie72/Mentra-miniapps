/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 */

export interface TranslationItem {
  id: number
  /** Unix ms when the final translation arrived. */
  at: number
  /** Detected source language code, e.g. "es-ES". */
  sourceLanguage: string
  /** Target language code, e.g. "en-US". */
  targetLanguage: string
  /** Translated text shown on the lens. */
  text: string
  /** Original speech, when Mentra supplies it (phone UI only). */
  originalText?: string
}

/** How much translation text is packed onto each lens page (wrap width). */
export type LensDensity = "comfortable" | "dense" | "maximum"

/** Fast: interim words follow to the newest page, lens renders before
 *  phone state, unproven interims buffer for evidence. Normal: v1.0.x. */
export type Pace = "fast" | "normal"

export interface AppState {
  /** True only while the user has explicitly switched listening on. */
  listening: boolean
  /** Newest first. Final translations only. Memory-only: entries
   *  (translation + original) auto-delete after historyRetentionMin
   *  minutes and are never persisted. Empty when retention is 0
   *  ("don't keep") — the current translation then lives only as a
   *  brief ephemeral last-translation for the lens/watch re-show. */
  history: TranslationItem[]
  /** Minutes translations are kept in memory only (0 = don't keep:
   *  not added to history, deleted shortly after leaving the lens).
   *  Never persisted as content; only this setting is stored.
   *  Default 10. */
  historyRetentionMin: number
  /** Live interim translation of the utterance in progress, or "". */
  interim: string
  interimSource: string
  currentId: number | null
  error: string
  notice: string
  /** Target language code translations land in, e.g. "en-US". */
  targetLanguage: string
  /** Seconds a finished translation page stays on the lens. */
  hideSec: number
  lensDensity: LensDensity
  pace: Pace
  /** Diagnostic: last translation event time/kind and lens render ms. */
  lastEventAt: number | null
  lastEventKind: string
  lastRenderMs: number | null
  /** True while a translation is showing on the lens. */
  onLens: boolean
  /** Final translations received this session. */
  translationCount: number
  /** Events ignored because the speech was already in the target
   *  language (or could not be proven otherwise). */
  ignoredCount: number
  /** Raw sourceLanguage value Mentra last reported (diagnostic). */
  lastSourceSeen: string
  startedAt: number | null
  page: number
  pageCount: number
  /** Diagnostic: last raw glasses input kind, verbatim, or null. */
  lastInput: string | null
  lastInputAt: number | null
  /** Diagnostic: last Galaxy Watch command accepted (bezel or button). */
  lastWatchCommand: "next" | "prev" | "top" | "toggle" | "ai" | null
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
  "save-settings": {targetLanguage: string; hideSec: number; lensDensity: LensDensity; pace: Pace; historyRetentionMin: number}
  "clear-all": Record<string, never>
  /** Clear translations/history (and the ephemeral last translation)
   *  now, without stopping listening. */
  "clear-history": Record<string, never>
  "show-item": {id: number}
  "share-item": {id: number}
  "next-page": Record<string, never>
  "prev-page": Record<string, never>

  // background → WebView
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
