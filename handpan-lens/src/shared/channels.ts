/**
 * Typed channel registry — messages between the background JSContext
 * (mic listening, pitch detection, lens) and the UI WebView (phone
 * screen: library, calibration, settings, diagnostics).
 *
 * Privacy: audio is processed in the background layer on the phone and
 * never recorded, saved or sent anywhere. The only stored data is the
 * calibration pitches and settings Charlie chooses, in session.storage
 * on the phone.
 */

import type {Sensitivity} from "./pitch"

export type AppStatus =
  | "stopped" // not listening; position kept
  | "calibrating" // listening for calibration strikes
  | "listening" // playing, advancing on heard notes
  | "manual" // playing without listening; phone/watch advance
  | "complete" // piece finished

export interface Settings {
  sensitivity: Sensitivity
  loop: boolean
  manualMode: boolean
  /** Label shown for note 9, e.g. "ding". */
  centreLabel: string
}

export interface Diagnostics {
  /** Last audio format Mentra reported, or "" if none yet. */
  audioFormat: string
  /** True when the format is compressed (LC3 etc.) and pitch detection is off. */
  compressedAudio: boolean
  sampleRate: number | null
  sampleRateAssumed: boolean
  lastChunkBytes: number
  chunkCount: number
  /** Current mic level (RMS 0–1) and adaptive noise floor. */
  level: number
  noiseFloor: number
  lastPitchHz: number | null
  lastMatchedNote: number | null
  lastConfidence: number | null
  lastHeardAt: number | null
  onsetCount: number
  lastInput: string | null
  lastWatchCommand: string | null
  watchCount: number
  hasMicPermission: boolean
  hasNotificationPermission: boolean
}

export interface AppState {
  status: AppStatus
  pieceId: string
  position: number
  totalNotes: number
  expectedNote: number | null
  mistakes: number
  loops: number
  /** Calibration: fundamental Hz per note 1–9 (index 0 unused). */
  profile: (number | null)[]
  calibratedCount: number
  /** Note currently being calibrated, or null. */
  calibratingNote: number | null
  settings: Settings
  /** Transient message, e.g. "Heard 4 — need 7". */
  message: string
  error: string
  diagnostics: Diagnostics
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  start: Record<string, never>
  stop: Record<string, never>
  restart: Record<string, never>
  "select-piece": {pieceId: string}
  "next-note": Record<string, never>
  "prev-note": Record<string, never>
  "start-calibration": {note?: number}
  "skip-calibration-note": Record<string, never>
  "cancel-calibration": Record<string, never>
  "set-note-frequency": {note: number; hz: number | null}
  "clear-calibration": Record<string, never>
  "update-settings": Partial<Settings>
  // background → WebView
  state: AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
