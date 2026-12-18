/**
 * Sat Nav — background JSContext entry point.
 *
 * Driving directions on the Even Realities G1 lens: ONE instruction at a
 * time (arrow + distance, the turn, then ETA · miles left · speed), set
 * up entirely on the phone before driving. Temple taps are not delivered
 * to miniapps on Charlie's G1, so nothing relies on them and no tap
 * instructions ever appear on the lens; the Galaxy Watch bezel (via the
 * G1 Bezel companion's G1_SCROLL_* notifications) previews the next /
 * previous turn and auto-returns to the current one after 10 s.
 * Watch button (same bridge): a tap posts G1_TOGGLE = start/stop
 * navigation, but ONLY when a route is already planned on the phone —
 * it never starts a search or destination entry from the watch (no
 * route = lens note "Set destination on phone"). A long press posts
 * G1_AI = repeat the current instruction (clears any bezel preview).
 * Only the open miniapp receives these; dedupe/debounce are shared
 * with bezel preview.
 *
 * Data: destination search is Nominatim and routing is the public OSRM
 * demo server — both keyless OpenStreetMap services. GPS coordinates are
 * sent only to those two services, only for search bias / routing /
 * re-routing. Favourites are stored on the phone only (intentionally
 * saved, kept until removed). Recents, search results and the current
 * destination are memory-only (v1.0.3): recents/search results
 * auto-delete on a rolling 10 minutes, and any recents/destination an
 * old version saved are purged on load, never restored. The live
 * destination/route while navigating never expires.
 * Location is subscribed only while navigating (plus a one-shot fix for
 * search bias and route start). Speed is computed from successive GPS
 * fixes (the SDK reports no speed) and smoothed; there is no speed-limit
 * display because there is no reliable free source for it.
 *
 * Safety: no live traffic, no lane guidance, phone GPS accuracy limits.
 * Not a replacement for road signs or attention to the road.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AppState, Channels, NavStatus, Place} from "../shared/channels"
import {
  distanceToPolylineM,
  formatClock,
  formatDistance,
  formatDuration,
  formatMiles,
  haversineM,
  parseRoute,
  speedBetweenMph,
  wrapText,
  type NavRoute,
} from "../shared/nav"

const WATCH_DEBOUNCE_MS = 250
const PREVIEW_RETURN_MS = 10000
const LENS_WRAP = 46
const MAX_RECENTS = 12
/** Recents/search results auto-delete this long after being added. */
const RECENT_TTL_MS = 10 * 60_000
const MAX_FAVOURITES = 24
/** Advance to the next turn once this close to its manoeuvre point. */
const ADVANCE_WITHIN_M = 25
/** …or once we have clearly passed it (closest approach, then receding). */
const PASSED_CLOSEST_M = 40
const PASSED_RECEDE_M = 15
const ARRIVE_WITHIN_M = 30
const OFF_ROUTE_M = 60
const OFF_ROUTE_FIXES = 2
const REROUTE_MIN_INTERVAL_MS = 20000
const MAX_REROUTES = 30
const ROUTE_GRACE_MS = 15000
const GPS_LOST_MS = 30000
const FETCH_TIMEOUT_MS = 15000

const STORAGE_KEYS = {
  // Legacy keys from versions that persisted recents/destination.
  // Only ever overwritten with "" now: both are memory-only.
  legacyRecents: "recents",
  favourites: "favourites",
  legacyDestination: "destination",
} as const

type WatchCommand = "next" | "prev" | "top" | "toggle" | "ai"

function matchWatchCommand(title: string, content: string): WatchCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_TOGGLE")) return "toggle"
  if (haystack.includes("G1_AI")) return "ai"
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

function placeId(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`
}

function isPlace(value: unknown): value is Place {
  if (typeof value !== "object" || value === null) return false
  const p = value as Place
  return (
    typeof p.name === "string" &&
    typeof p.lat === "number" &&
    typeof p.lng === "number"
  )
}

function normalisePlace(p: Place): Place {
  return {
    id: p.id || placeId(p.lat, p.lng),
    name: p.name,
    detail: p.detail ?? "",
    lat: p.lat,
    lng: p.lng,
  }
}

/**
 * fetch with a hard timeout (AbortController may not exist in JSContext).
 * Nominatim and the OSRM demo server reject requests with no
 * User-Agent (verified: HTTP 403 with an empty UA, 200 with one), so
 * identify the app explicitly — also what Nominatim's usage policy asks.
 */
async function fetchJson(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<unknown> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("request timed out")), timeoutMs),
  )
  const res = await Promise.race([
    fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "SatNav-MentraMiniapp/1.0.3 (personal use; OpenStreetMap data)",
      },
    }),
    timeout,
  ])
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>

  let status: NavStatus = "idle"
  let destination: Place | null = null
  let searchResults: Place[] = []
  let searchResultsAt: number | null = null
  let searchQuery = ""
  let recents: Place[] = []
  let recentsTimer: ReturnType<typeof setTimeout> | null = null
  let favourites: Place[] = []
  let route: NavRoute | null = null
  let routeFetchedAt = 0
  let targetIndex = 0
  let previewIndex: number | null = null
  let previewTimer: ReturnType<typeof setTimeout> | null = null
  let distanceToNextM: number | null = null
  let remainingM: number | null = null
  let remainingS: number | null = null
  let etaAt: number | null = null
  let gps: AppState["gps"] = null
  let lastFixAt = 0
  let gpsLost = false
  let speedMph: number | null = null
  let headingDeg: number | null = null
  let rerouteCount = 0
  let error = ""
  let notice = ""
  let lastRouteError = ""
  let paused = false

  // Progress tracking for the current target manoeuvre.
  let minDistToTarget = Infinity
  let prevDistToTarget: number | null = null
  let offRouteFixes = 0
  let lastRerouteAt = 0
  /** Incremented whenever an in-flight route fetch becomes stale. */
  let routeToken = 0
  let lastGpsRefreshAt = 0

  let unsubscribeLocation: (() => void) | null = null
  let unsubscribeHeading: (() => void) | null = null
  let watchdog: ReturnType<typeof setInterval> | null = null
  let lastHeadingPushAt = 0

  // Diagnostics
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  /** Brief lens note (e.g. "Set destination on phone"), then status returns. */
  let lensNote = ""
  let lensNoteTimer: ReturnType<typeof setTimeout> | null = null
  /** G1_AI repeat marker: current instruction header gains "· again". */
  let repeatUntil = 0
  let repeatTimer: ReturnType<typeof setTimeout> | null = null
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let lastLensText = ""

  /** Rolling auto-delete: drop recents older than 10 minutes and
   *  search results older than 10 minutes, then arm a timer for the
   *  next expiry. Favourites, the destination and a live route are
   *  never touched. */
  function pruneRecents(): void {
    const now = Date.now()
    const before = recents.length
    recents = recents.filter(
      (p) => p.addedAt !== undefined && now - p.addedAt < RECENT_TTL_MS,
    )
    let changed = recents.length !== before
    if (
      searchResultsAt !== null &&
      now - searchResultsAt >= RECENT_TTL_MS &&
      status !== "searching"
    ) {
      searchResults = []
      searchResultsAt = null
      changed = true
    }
    if (recentsTimer !== null) clearTimeout(recentsTimer)
    recentsTimer = null
    const expiries = [
      ...recents.map((p) => (p.addedAt ?? now) + RECENT_TTL_MS),
      ...(searchResultsAt !== null
        ? [searchResultsAt + RECENT_TTL_MS]
        : []),
    ]
    if (expiries.length > 0) {
      const next = Math.min(...expiries)
      recentsTimer = setTimeout(() => {
        recentsTimer = null
        pruneRecents()
        refresh()
      }, Math.max(0, next - now))
    }
    if (changed) refresh()
  }

  function snapshot(): AppState {
    return {
      status,
      destination,
      searchResults,
      searchQuery,
      recents,
      favourites,
      routeDistanceM: route?.distanceM ?? null,
      routeDurationS: route?.durationS ?? null,
      steps:
        route?.steps.map((s) => ({
          instruction: s.instruction,
          arrow: s.arrow,
          distanceM: s.distanceM,
          durationS: s.durationS,
          type: s.type,
        })) ?? [],
      targetIndex,
      previewIndex,
      distanceToNextM,
      remainingM,
      remainingS,
      etaAt,
      gps,
      gpsLost,
      speedMph,
      headingDeg,
      rerouteCount,
      error,
      notice,
      lastRouteError,
      lastInput,
      lastInputAt,
      lastWatchCommand,
      lastWatchAt,
      watchCount,
      watchNote,
      hasNotificationPermission: session.phone.notifications.hasPermission,
      hasLocationPermission: session.location.hasPermission,
    }
  }

  function pushState(): void {
    ui.send("state", snapshot())
  }

  // ---- lens --------------------------------------------------------------

  function canvas(): {w: number; h: number} {
    const d = session.capabilities?.display
    return {w: d?.width ?? 576, h: d?.height ?? 288}
  }

  function footerLine(): string {
    const eta = etaAt ? `ETA ${formatClock(etaAt)}` : "ETA —"
    const miles = remainingM !== null ? formatMiles(remainingM) : "— mi"
    const speed =
      speedMph === null ? "— mph" : `${speedMph > 2 ? Math.round(speedMph) : 0} mph`
    return `${eta} · ${miles} · ${speed}`
  }

  /** Instruction wrapped to at most 2 lens lines. */
  function instructionLines(instruction: string): string[] {
    const lines = wrapText(instruction, LENS_WRAP)
    if (lines.length <= 2) return lines
    const second = lines[1]
    return [lines[0], second.length > LENS_WRAP - 1 ? second.slice(0, LENS_WRAP - 1) + "…" : second + "…"]
  }

  function lensText(): string {
    if (lensNote) return lensNote
    const destName = destination?.name ?? ""
    switch (status) {
      case "arrived":
        return ["⚑ Arrived", ...wrapText(destName, LENS_WRAP).slice(0, 2), "", ""].join("\n")
      case "searching":
        return "Sat Nav\nSearching…"
      case "routing":
        return `Sat Nav\nFinding route${destName ? ` to ${destName}` : ""}…`
      case "ready":
        return [
          "Sat Nav · ready",
          ...wrapText(destName, LENS_WRAP).slice(0, 2),
          route ? `${formatMiles(route.distanceM)} · ${formatDuration(route.durationS)}` : "",
          "Ready to start",
        ].join("\n")
      case "navigating":
      case "rerouting": {
        const step = route?.steps[previewIndex ?? targetIndex]
        if (!step) return "Sat Nav\nNavigating…"
        if (status === "rerouting") {
          return ["⟳ Re-routing…", ...instructionLines(step.instruction), "", footerLine()].join("\n")
        }
        if (gpsLost) {
          return ["GPS signal lost", ...instructionLines(step.instruction), "", footerLine()].join("\n")
        }
        let distLabel: string
        if (previewIndex === null) {
          distLabel = formatDistance(distanceToNextM ?? step.distanceM)
        } else if (previewIndex > targetIndex && route) {
          let ahead = distanceToNextM ?? 0
          for (let i = targetIndex; i < previewIndex; i++) {
            ahead += route.steps[i].distanceM
          }
          distLabel = formatDistance(ahead)
        } else {
          distLabel = "behind"
        }
        const header =
          `${step.arrow} ${distLabel}` +
          (previewIndex !== null ? " · preview" : "") +
          (Date.now() < repeatUntil ? " · again" : "")
        return [header, ...instructionLines(step.instruction), "", footerLine()].join("\n")
      }
      default: {
        if (error && !destination) return `Sat Nav\n${error}`
        if (destination) {
          return [
            paused ? "Sat Nav · paused" : "Sat Nav",
            ...wrapText(destName, LENS_WRAP).slice(0, 2),
          ].join("\n")
        }
        return "Sat Nav\nSet destination on phone"
      }
    }
  }

  function clearLensNote(): void {
    lensNote = ""
    if (lensNoteTimer !== null) {
      clearTimeout(lensNoteTimer)
      lensNoteTimer = null
    }
  }

  function showLensNote(text: string): void {
    lensNote = text
    if (lensNoteTimer !== null) clearTimeout(lensNoteTimer)
    lensNoteTimer = setTimeout(() => {
      lensNoteTimer = null
      lensNote = ""
      refresh()
    }, 2500)
    refresh()
  }

  function renderLens(): void {
    const text = lensText()
    if (text === lastLensText) return
    lastLensText = text
    const {w, h} = canvas()
    void session.display.render([
      {
        type: "text",
        id: "body",
        box: {x: 0, y: 0, w, h},
        text,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function refresh(): void {
    pushState()
    renderLens()
  }

  // ---- persistence ---------------------------------------------------------

  /** Only favourites persist. Recents/destination are memory-only;
   *  their legacy keys are overwritten empty on every write. */
  async function persist(): Promise<void> {
    try {
      await session.storage.setMultiple({
        [STORAGE_KEYS.legacyRecents]: "",
        [STORAGE_KEYS.favourites]: JSON.stringify(favourites),
        [STORAGE_KEYS.legacyDestination]: "",
      })
    } catch {
      // best-effort
    }
  }

  async function hydrate(): Promise<void> {
    try {
      const stored = await session.storage.getAll()
      const parseList = (raw: string | undefined): Place[] => {
        if (!raw) return []
        const parsed: unknown = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed.filter(isPlace).map(normalisePlace) : []
      }
      // Recents and the last destination are NOT restored —
      // memory-only now (see header). Favourites are kept.
      favourites = parseList(stored[STORAGE_KEYS.favourites]).slice(0, MAX_FAVOURITES)
    } catch {
      // first run: start clean
    }
    void persist() // purge legacy recents/destination keys
    refresh()
  }

  // ---- GPS -----------------------------------------------------------------

  function recordFix(lat: number, lng: number, accuracy?: number): void {
    const now = Date.now()
    const prev = gps
    if (prev) {
      const instant = speedBetweenMph(
        {lat: prev.lat, lng: prev.lng, at: prev.at, accuracy: prev.accuracy ?? undefined},
        {lat, lng, at: now, accuracy},
      )
      if (instant !== null) {
        speedMph = speedMph === null ? instant : speedMph * 0.6 + instant * 0.4
      }
    }
    gps = {lat, lng, accuracy: accuracy ?? null, at: now}
    lastFixAt = now
    gpsLost = false
  }

  /** One-shot fix with timeout; null when GPS is unavailable. */
  async function getFix(timeoutMs = 8000): Promise<AppState["gps"]> {
    try {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("gps timed out")), timeoutMs),
      )
      const fix = await Promise.race([session.location.getOnce(), timeout])
      recordFix(fix.lat, fix.lng, fix.accuracy)
      return gps
    } catch {
      return null
    }
  }

  /** Refresh GPS for search bias / status when the phone UI opens. */
  function refreshGps(): void {
    if (status === "navigating" || status === "rerouting") return
    const now = Date.now()
    if (now - lastGpsRefreshAt < 60000) return
    lastGpsRefreshAt = now
    void getFix().then(() => refresh())
  }

  // ---- search + routing ------------------------------------------------------

  let searchToken = 0

  /**
   * Place search. Photon (komoot) first — verified to answer without a
   * User-Agent, unlike Nominatim which 403s — with Nominatim as
   * fallback. Query strings are built by hand: URLSearchParams may not
   * exist in Mentra's JSContext, and v1.0.0 built params outside its
   * try block, so a throw there left the UI stuck on "Searching…".
   * Never waits on GPS: uses the last fix for bias if we have one.
   */
  async function search(query: string): Promise<void> {
    const q = query.trim()
    if (!q || status === "navigating" || status === "rerouting") return
    const token = ++searchToken
    searchQuery = q
    status = "searching"
    error = ""
    notice = ""
    refresh()
    if (!gps) refreshGps() // background only; search proceeds regardless
    try {
      let results: Place[] = []
      let lastError: unknown = null
      try {
        results = await searchPhoton(q)
      } catch (e) {
        lastError = e
      }
      if (results.length === 0) {
        try {
          results = await searchNominatim(q)
        } catch (e) {
          lastError = e
        }
      }
      if (token !== searchToken) return // cancelled or superseded
      if (results.length === 0 && lastError) throw lastError
      searchResults = results
      searchResultsAt = results.length > 0 ? Date.now() : null
      pruneRecents()
      status = route && destination ? "ready" : "idle"
      if (searchResults.length === 0) {
        notice = `No places found for \u201c${q}\u201d. Try a town or postcode too.`
      }
    } catch (e) {
      if (token !== searchToken) return
      status = route && destination ? "ready" : "idle"
      error = `Search failed (${e instanceof Error ? e.message : "network error"}). Check the phone connection and try again.`
    }
    refresh()
  }

  function cancelSearch(): void {
    searchToken += 1
    if (status === "searching") {
      status = route && destination ? "ready" : "idle"
      notice = "Search cancelled."
    }
    refresh()
  }

  async function searchPhoton(q: string): Promise<Place[]> {
    let url =
      "https://photon.komoot.io/api/?q=" + encodeURIComponent(q) +
      "&limit=6&lang=en"
    if (gps) url += `&lat=${gps.lat}&lon=${gps.lng}`
    const json = (await fetchJson(url, 10000)) as {
      features?: Array<{
        geometry?: {coordinates?: [number, number]}
        properties?: Record<string, string | undefined>
      }>
    }
    const seen = new Set<string>()
    const out: Place[] = []
    for (const f of json.features ?? []) {
      const coords = f.geometry?.coordinates
      if (!coords) continue
      const lng = Number(coords[0])
      const lat = Number(coords[1])
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
      const props = f.properties ?? {}
      if (props.countrycode && props.countrycode !== "GB") continue
      const id = placeId(lat, lng)
      if (seen.has(id)) continue
      seen.add(id)
      const name =
        (props.name ?? "").trim() ||
        [props.street, props.housenumber].filter(Boolean).join(" ").trim() ||
        (props.city ?? "").trim() ||
        "Unnamed place"
      const detail = [
        props.street && props.street !== name ? props.street : "",
        props.district ?? "",
        props.city && props.city !== name ? props.city : "",
        props.county ?? "",
        props.postcode ?? "",
      ]
        .filter(Boolean)
        .filter((v, i, a) => a.indexOf(v) === i)
        .join(", ")
      out.push({id, name, detail, lat, lng})
    }
    return out
  }

  async function searchNominatim(q: string): Promise<Place[]> {
    let url =
      "https://nominatim.openstreetmap.org/search?q=" +
      encodeURIComponent(q) +
      "&format=jsonv2&limit=6&countrycodes=gb&accept-language=en-GB"
    if (gps) {
      const d = 0.5
      url +=
        `&viewbox=${gps.lng - d},${gps.lat + d},${gps.lng + d},${gps.lat - d}` +
        "&bounded=0"
    }
    const json = (await fetchJson(url, 10000)) as Array<{
      display_name?: string
      name?: string
      lat?: string
      lon?: string
    }>
    const seen = new Set<string>()
    const out: Place[] = []
    for (const item of json) {
      const lat = Number(item.lat)
      const lng = Number(item.lon)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
      const id = placeId(lat, lng)
      if (seen.has(id)) continue
      seen.add(id)
      const parts = (item.display_name ?? "").split(",").map((x) => x.trim())
      const name = (item.name ?? "").trim() || parts[0] || "Unnamed place"
      const detail = parts.filter((x) => x !== name).join(", ")
      out.push({id, name, detail, lat, lng})
    }
    return out
  }

  async function fetchRoute(fromLat: number, fromLng: number): Promise<NavRoute> {
    if (!destination) throw new Error("no destination set")
    const path =
      `/route/v1/driving/` +
      `${fromLng},${fromLat};${destination.lng},${destination.lat}` +
      `?overview=full&geometries=geojson&steps=true`
    // OSRM demo server first, FOSSGIS mirror as fallback (same API).
    const bases = [
      "https://router.project-osrm.org",
      "https://routing.openstreetmap.de/routed-car",
    ]
    let lastError: unknown = null
    for (const base of bases) {
      try {
        const json = await fetchJson(base + path)
        const parsed = parseRoute(json, destination.name)
        if (parsed) return parsed
        lastError = new Error("no driving route found to that destination")
      } catch (e) {
        lastError = e
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error("no driving route found to that destination")
  }

  function adoptRoute(newRoute: NavRoute): void {
    route = newRoute
    routeFetchedAt = Date.now()
    targetIndex = Math.min(1, Math.max(0, newRoute.steps.length - 1))
    previewIndex = null
    minDistToTarget = Infinity
    prevDistToTarget = null
    offRouteFixes = 0
    remainingM = newRoute.distanceM
    remainingS = newRoute.durationS
    etaAt = Date.now() + newRoute.durationS * 1000
    distanceToNextM = gps
      ? haversineM(gps.lat, gps.lng, newRoute.steps[targetIndex].lat, newRoute.steps[targetIndex].lng)
      : null
  }

  /** Plan (or re-plan) the route for preview before starting. */
  async function planRoute(): Promise<void> {
    if (!destination) return
    const token = ++routeToken
    status = "routing"
    error = ""
    refresh()
    const fix = gps && Date.now() - gps.at < 60000 ? gps : await getFix()
    if (token !== routeToken) return
    if (!fix) {
      status = "idle"
      error = "No GPS fix yet — check location permission for Sat Nav, then select the destination again."
      lastRouteError = error
      refresh()
      return
    }
    try {
      const newRoute = await fetchRoute(fix.lat, fix.lng)
      if (token !== routeToken) return
      adoptRoute(newRoute)
      status = "ready"
      notice = ""
    } catch (e) {
      if (token !== routeToken) return
      status = "idle"
      lastRouteError = e instanceof Error ? e.message : "routing failed"
      error = `Could not plan a route: ${lastRouteError}.`
    }
    refresh()
  }

  function selectPlace(place: Place): void {
    if (status === "navigating" || status === "rerouting") return
    destination = normalisePlace(place)
    paused = false
    route = null
    remainingM = remainingS = etaAt = distanceToNextM = null
    recents = [
      {...destination, addedAt: Date.now()},
      ...recents.filter((p) => p.id !== destination!.id),
    ].slice(0, MAX_RECENTS)
    pruneRecents()
    void planRoute()
  }

  function toggleFavourite(place: Place): void {
    const p = normalisePlace(place)
    if (favourites.some((f) => f.id === p.id)) {
      favourites = favourites.filter((f) => f.id !== p.id)
    } else {
      favourites = [p, ...favourites].slice(0, MAX_FAVOURITES)
    }
    void persist()
    refresh()
  }

  // ---- navigation ------------------------------------------------------------

  function updateProgress(): void {
    if (!route || !gps || !destination) return
    const steps = route.steps

    // Arrival: close to the destination on the final approach.
    const distToDest = haversineM(gps.lat, gps.lng, destination.lat, destination.lng)
    if (
      targetIndex >= steps.length - 1 &&
      (distToDest < ARRIVE_WITHIN_M ||
        haversineM(gps.lat, gps.lng, steps[steps.length - 1].lat, steps[steps.length - 1].lng) <
          ARRIVE_WITHIN_M)
    ) {
      arrive()
      return
    }

    // Advance past manoeuvres we have reached or clearly passed.
    while (targetIndex < steps.length) {
      const step = steps[targetIndex]
      const d = haversineM(gps.lat, gps.lng, step.lat, step.lng)
      const passed =
        minDistToTarget < PASSED_CLOSEST_M &&
        prevDistToTarget !== null &&
        d > prevDistToTarget &&
        d > minDistToTarget + PASSED_RECEDE_M
      if (step.type !== "arrive" && (d < ADVANCE_WITHIN_M || passed)) {
        targetIndex += 1
        minDistToTarget = Infinity
        prevDistToTarget = null
        continue
      }
      distanceToNextM = d
      minDistToTarget = Math.min(minDistToTarget, d)
      prevDistToTarget = d
      break
    }
    if (targetIndex >= steps.length) {
      arrive()
      return
    }

    let restM = distanceToNextM ?? 0
    let restS = 0
    for (let i = targetIndex; i < steps.length; i++) {
      restM += steps[i].distanceM
      restS += steps[i].durationS
    }
    const prevStep = steps[targetIndex - 1]
    if (prevStep && prevStep.distanceM > 0 && distanceToNextM !== null) {
      const frac = Math.max(0, Math.min(1, distanceToNextM / prevStep.distanceM))
      restS += prevStep.durationS * frac
    }
    remainingM = restM
    remainingS = restS
    etaAt = Date.now() + restS * 1000
  }

  function checkOffRoute(): void {
    if (!route || !gps || status !== "navigating") return
    if (Date.now() - routeFetchedAt < ROUTE_GRACE_MS) return
    if ((speedMph ?? 0) <= 3) return // parked / crawling: don't churn routes
    const threshold = Math.max(OFF_ROUTE_M, (gps.accuracy ?? 0) * 1.5)
    const d = distanceToPolylineM(gps.lat, gps.lng, route.polyline)
    if (d <= threshold) {
      offRouteFixes = 0
      return
    }
    offRouteFixes += 1
    if (offRouteFixes < OFF_ROUTE_FIXES) return
    if (Date.now() - lastRerouteAt < REROUTE_MIN_INTERVAL_MS) return
    if (rerouteCount >= MAX_REROUTES) {
      notice = "Off route — re-route limit reached. Stop and restart navigation when safe."
      offRouteFixes = 0
      refresh()
      return
    }
    void reroute()
  }

  async function reroute(): Promise<void> {
    if (!gps || !destination) return
    const token = ++routeToken
    lastRerouteAt = Date.now()
    status = "rerouting"
    refresh()
    try {
      const newRoute = await fetchRoute(gps.lat, gps.lng)
      if (token !== routeToken || status !== "rerouting") return
      adoptRoute(newRoute)
      rerouteCount += 1
      status = "navigating"
      error = ""
      updateProgress()
    } catch (e) {
      if (token !== routeToken) return
      // Keep the last instruction on the lens; try again later if still off route.
      lastRouteError = e instanceof Error ? e.message : "re-route failed"
      status = "navigating"
      offRouteFixes = 0
    }
    refresh()
  }

  function subscribeSensors(): void {
    unsubscribeLocation?.()
    unsubscribeHeading?.()
    unsubscribeLocation = session.location.onUpdate((data) => {
      recordFix(data.lat, data.lng, data.accuracy)
      if (status === "navigating" || status === "rerouting") {
        if (status === "navigating") {
          updateProgress()
          checkOffRoute()
        }
        refresh()
      }
    })
    try {
      unsubscribeHeading = session.heading.onUpdate((data) => {
        headingDeg = data.degrees
        const now = Date.now()
        if (now - lastHeadingPushAt > 2000) {
          lastHeadingPushAt = now
          pushState()
        }
      })
    } catch {
      unsubscribeHeading = null
    }
    if (watchdog) clearInterval(watchdog)
    watchdog = setInterval(() => {
      if (status !== "navigating" && status !== "rerouting") return
      const silentMs = Date.now() - lastFixAt
      if (silentMs > 6000) speedMph = null
      const lost = silentMs > GPS_LOST_MS
      if (lost !== gpsLost) gpsLost = lost
      refresh() // ETA clock + GPS-lost lens
    }, 5000)
  }

  function unsubscribeSensors(): void {
    unsubscribeLocation?.()
    unsubscribeLocation = null
    unsubscribeHeading?.()
    unsubscribeHeading = null
    if (watchdog) clearInterval(watchdog)
    watchdog = null
    speedMph = null
    headingDeg = null
    gpsLost = false
  }

  async function startNavigation(): Promise<void> {
    if (!destination || status === "navigating" || status === "rerouting") return
    clearLensNote()
    const token = ++routeToken
    status = "routing"
    error = ""
    notice = ""
    paused = false
    refresh()
    const fix = await getFix()
    if (token !== routeToken) return
    if (!fix) {
      status = route ? "ready" : "idle"
      error = "No GPS fix yet — check location permission for Sat Nav and that the phone can see the sky."
      lastRouteError = error
      refresh()
      return
    }
    try {
      // Always route fresh from where we actually are now.
      const newRoute = await fetchRoute(fix.lat, fix.lng)
      if (token !== routeToken) return
      adoptRoute(newRoute)
      rerouteCount = 0
      lastRerouteAt = 0
      lastFixAt = Date.now() // GPS-lost grace from start
      status = "navigating"
      subscribeSensors()
      updateProgress()
    } catch (e) {
      if (token !== routeToken) return
      status = route ? "ready" : "idle"
      lastRouteError = e instanceof Error ? e.message : "routing failed"
      error = `Could not start navigation: ${lastRouteError}.`
    }
    refresh()
  }

  function stopNavigation(): void {
    clearLensNote()
    routeToken += 1
    unsubscribeSensors()
    clearPreview()
    if (status === "navigating" || status === "rerouting" || status === "routing") {
      status = "idle"
      paused = true
    }
    refresh()
  }

  function arrive(): void {
    clearLensNote()
    routeToken += 1
    unsubscribeSensors()
    clearPreview()
    status = "arrived"
    remainingM = 0
    remainingS = 0
    etaAt = Date.now()
    distanceToNextM = 0
    notice = `Arrived at ${destination?.name ?? "your destination"}.`
    refresh()
  }

  function clearDestination(): void {
    if (status === "navigating" || status === "rerouting") return
    clearLensNote()
    routeToken += 1
    destination = null
    route = null
    status = "idle"
    paused = false
    error = ""
    notice = ""
    remainingM = remainingS = etaAt = distanceToNextM = null
    void persist()
    refresh()
  }

  // ---- bezel preview -----------------------------------------------------------

  function clearPreview(): void {
    previewIndex = null
    if (previewTimer) clearTimeout(previewTimer)
    previewTimer = null
  }

  function applyWatchCommand(command: WatchCommand): void {
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    if (command === "toggle") {
      // Watch button tap: start/stop ONLY with a route already planned
      // on the phone. Never starts a search/destination entry — driving
      // safety: nothing to type or pick from the watch.
      if (status === "navigating" || status === "rerouting") {
        stopNavigation()
        watchNote = "navigation stopped"
      } else if (
        route &&
        destination &&
        (status === "ready" || (status === "idle" && paused))
      ) {
        watchNote = "starting navigation"
        void startNavigation()
      } else if (status === "routing" && route && destination) {
        // Start already in progress (re-routing from here): tap cancels it.
        stopNavigation()
        watchNote = "start cancelled"
      } else if (status === "searching" || status === "routing") {
        watchNote = "route not ready yet"
        refresh()
      } else if (status === "arrived") {
        watchNote = "already arrived"
        refresh()
      } else {
        watchNote = "no route planned — set destination on phone"
        showLensNote("Sat Nav\nSet destination on phone")
      }
      pushState()
      return
    }
    if (command === "ai") {
      // Watch button long press: repeat the current instruction —
      // clears any bezel preview and marks the live instruction
      // "· again" briefly (the instruction itself stays live).
      if (route && (status === "navigating" || status === "rerouting")) {
        clearPreview()
        repeatUntil = Date.now() + 3000
        if (repeatTimer !== null) clearTimeout(repeatTimer)
        repeatTimer = setTimeout(() => {
          repeatTimer = null
          repeatUntil = 0
          refresh()
        }, 3000)
        watchNote = "repeating current turn"
        refresh()
      } else if (!destination) {
        watchNote = "not navigating — set destination on phone"
        showLensNote("Sat Nav\nSet destination on phone")
      } else {
        watchNote = "not navigating — nothing to repeat"
        refresh()
      }
      pushState()
      return
    }
    if (!route || (status !== "navigating" && status !== "rerouting")) {
      watchNote = "not navigating"
      refresh()
      return
    }
    if (command === "top") {
      clearPreview()
      watchNote = "back to current turn"
      refresh()
      return
    }
    const base = previewIndex ?? targetIndex
    const next = Math.max(
      0,
      Math.min(route.steps.length - 1, base + (command === "next" ? 1 : -1)),
    )
    if (next === targetIndex) {
      clearPreview()
      watchNote = "current turn"
    } else {
      previewIndex = next
      if (previewTimer) clearTimeout(previewTimer)
      previewTimer = setTimeout(() => {
        previewTimer = null
        previewIndex = null
        watchNote = "preview ended"
        refresh()
      }, PREVIEW_RETURN_MS)
      watchNote = `preview turn ${next + 1}/${route.steps.length}`
    }
    refresh()
  }

  session.phone.notifications.on((data) => {
    const command = matchWatchCommand(data.title ?? "", data.content ?? "")
    if (!command) return
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) return
    if (data.notificationId) {
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (now - lastWatchCommandAt < WATCH_DEBOUNCE_MS) return
    lastWatchCommandAt = now
    applyWatchCommand(command)
  })

  // ---- glasses input (diagnostic only; never relied on) -------------------------

  session.input.onTouch((data) => {
    lastInput = data.kind
    lastInputAt = Date.now()
    pushState()
  })

  session.input.onButtonPress((data) => {
    lastInput = data.pressType === "long" ? "button_long" : "button_short"
    lastInputAt = Date.now()
    pushState()
  })

  // ---- phone UI commands ----------------------------------------------------------

  ui.onOpen(() => {
    pruneRecents()
    pushState()
    refreshGps()
  })
  ui.on("request-state", () => {
    pruneRecents()
    pushState()
    refreshGps()
  })
  ui.on("search", ({query}) => void search(query))
  ui.on("cancel-search", () => cancelSearch())
  ui.on("select-place", ({place}) => selectPlace(place))
  ui.on("toggle-favourite", ({place}) => toggleFavourite(place))
  ui.on("clear-destination", () => clearDestination())
  ui.on("clear-recents", () => {
    recents = []
    pruneRecents()
    void persist() // also purges legacy saved recents
    refresh()
  })
  ui.on("start-navigation", () => void startNavigation())
  ui.on("stop-navigation", () => stopNavigation())

  await hydrate()
})
