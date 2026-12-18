/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses + GPS + routing logic) and the UI WebView
 * (phone screen). All searching/routing happens in background; the phone
 * UI only sends commands and renders state.
 */

export interface Place {
  /** Stable key from rounded coordinates. */
  id: string
  /** Unix ms when added to recents (recents only; favourites and the
   *  current destination carry no timestamp and never expire).
   *  A recent auto-deletes 10 minutes after this, rolling. */
  addedAt?: number
  /** Short name, e.g. "Peterborough Cathedral". */
  name: string
  /** Rest of the address, e.g. "Gravel Walk, Peterborough, PE1 1XS". */
  detail: string
  lat: number
  lng: number
}

export interface StepView {
  instruction: string
  arrow: string
  /** Metres travelled after this manoeuvre. */
  distanceM: number
  durationS: number
  type: string
}

export type NavStatus =
  | "idle" // no destination / paused
  | "searching"
  | "routing" // fetching the first route
  | "ready" // route planned, not yet navigating
  | "navigating"
  | "rerouting"
  | "arrived"

export interface AppState {
  status: NavStatus
  destination: Place | null
  searchResults: Place[]
  searchQuery: string
  /** Memory-only, each auto-deleting 10 minutes after selection. */
  recents: Place[]
  /** Intentionally saved by the user; kept until removed. */
  favourites: Place[]
  /** Planned route summary (null until a route is fetched). */
  routeDistanceM: number | null
  routeDurationS: number | null
  steps: StepView[]
  /** Index of the next manoeuvre to execute (the one on the lens). */
  targetIndex: number
  /** Bezel preview step index, or null when showing the current turn. */
  previewIndex: number | null
  /** Metres to the next manoeuvre (null before GPS/route). */
  distanceToNextM: number | null
  remainingM: number | null
  remainingS: number | null
  /** ETA as unix ms. */
  etaAt: number | null
  gps: {lat: number; lng: number; accuracy: number | null; at: number} | null
  gpsLost: boolean
  /** Smoothed speed from successive GPS fixes; null when unknown. */
  speedMph: number | null
  headingDeg: number | null
  rerouteCount: number
  error: string
  notice: string
  // Diagnostics
  lastRouteError: string
  lastInput: string | null
  lastInputAt: number | null
  lastWatchCommand: "next" | "prev" | "top" | "toggle" | "ai" | null
  lastWatchAt: number | null
  watchCount: number
  watchNote: string
  hasNotificationPermission: boolean
  hasLocationPermission: boolean
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  search: {query: string}
  "cancel-search": Record<string, never>
  "select-place": {place: Place}
  "toggle-favourite": {place: Place}
  "clear-destination": Record<string, never>
  "clear-recents": Record<string, never>
  "start-navigation": Record<string, never>
  "stop-navigation": Record<string, never>

  // background → WebView
  state: AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
