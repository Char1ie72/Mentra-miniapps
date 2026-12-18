/**
 * Typed channel registry — messages between background (glasses logic,
 * astronomy + weather computation) and the phone UI.
 */

export interface HourForecast {
  /** Unix ms. */
  at: number
  cloud: number
  cloudLow: number
  cloudMid: number
  cloudHigh: number
  tempC: number
  dewPointC: number
  humidity: number
  windKmh: number
}

export interface WeatherState {
  status: "idle" | "loading" | "ok" | "error"
  error: string
  fetchedAt: number | null
  hours: HourForecast[]
  /** Compact verdicts computed in background. */
  currentCloud: number | null
  bestWindow: string
  score: number | null // 0..10 clear-sky score for tonight
  dewRisk: string
}

export interface TargetView {
  id: string
  name: string
  kind: string // catalogue type, or "planet" / "moon"
  mag: number | null
  sizeArcmin: number | null
  altNow: number
  azNow: number
  compass: string
  maxAlt: number
  transitAt: number | null
  visibleFrom: number | null
  visibleTo: number | null
  score: number
  hints: string[] // DWARF 3 starting-point hints (guide view)
}

export interface AppState {
  ready: boolean
  error: string
  locationSource: "gps" | "manual" | "none"
  lat: number | null
  lon: number | null
  manualLat: string
  manualLon: string
  /** Tonight summary. */
  darkStart: number | null
  darkEnd: number | null
  sunAltNow: number | null
  moonPhase: string
  moonIllumination: number | null // 0..1
  moonAltNow: number | null
  moonAzNow: number | null
  verdict: string
  weather: WeatherState
  targets: TargetView[]
  selectedId: string | null
  /** Phone-compass experiment. */
  headingDeg: number | null
  headingNearest: string
  lensPage: number
  lensPageCount: number
  updatedAt: number | null
  /** Hands-free lens paging (default on). */
  autoAdvance: boolean
  /** Diagnostic: last raw glasses input kind, verbatim, or null. */
  lastInput: string | null
  lastInputAt: number | null
  /** Diagnostic: last Galaxy Watch command accepted (bezel or button) via the
   *  G1 Bezel phone companion's silent notifications, or null. */
  lastWatchCommand: "next" | "prev" | "top" | "toggle" | "ai" | null
  lastWatchAt: number | null
  /** Watch commands accepted this session (after dedupe/debounce). */
  watchCount: number
  /** What the last watch command did, e.g. "page 2/5".
   *  Empty until the first command. */
  watchNote: string
  /** Whether Mentra has granted this miniapp notification access. */
  hasNotificationPermission: boolean
}

export interface Channels {
  // WebView → background
  "request-state": Record<string, never>
  "refresh": Record<string, never>
  "select-target": {id: string}
  "save-manual-location": {lat: string; lon: string}
  "use-gps": Record<string, never>
  "next-page": Record<string, never>
  "prev-page": Record<string, never>
  "toggle-auto-advance": Record<string, never>
  // background → WebView
  "state": AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
