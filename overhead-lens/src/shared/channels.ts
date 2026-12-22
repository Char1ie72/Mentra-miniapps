/**
 * Typed channel registry — messages between the background JSContext
 * (GPS + adsb.lol polling + lens) and the UI WebView (phone screen).
 * The phone UI only sends commands and renders state; nothing is
 * stored anywhere (no history, no saved list).
 */

export interface AircraftView {
  hex: string
  title: string
  flight: string
  registration: string
  /** e.g. "Overhead in 4 min" */
  etaLabel: string
  etaMin: number | null
  /** e.g. "Passes 0.8 mi N" */
  passesLabel: string
  altLabel: string
  speedLabel: string
  distanceMi: number
}

export type AppStatus = "stopped" | "starting" | "running"

export interface AppState {
  status: AppStatus
  /** Aircraft predicted overhead soon, soonest first. */
  overhead: AircraftView[]
  /** Nearest other aircraft, for the nothing-overhead case. */
  nearest: AircraftView | null
  /** Index currently shown on the lens. */
  pageIndex: number
  /** Total airborne aircraft in the last feed. */
  aircraftCount: number
  requestCount: number
  lastFetchAt: number | null
  /** GPS fix quality only — coordinates never reach the phone UI state. */
  gpsAccuracyM: number | null
  gpsAt: number | null
  error: string
  notice: string
  // Diagnostics (first-version, per the G1 miniapp convention)
  lastInput: string | null
  lastInputAt: number | null
  lastWatchCommand: string | null
  lastWatchAt: number | null
  watchCount: number
  watchNote: string
  hasNotificationPermission: boolean
  hasLocationPermission: boolean
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  start: Record<string, never>
  stop: Record<string, never>
  refresh: Record<string, never>
  // background → WebView
  state: AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
