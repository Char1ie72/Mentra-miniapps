/**
 * Pure navigation logic — no SDK imports, so it can be unit-tested with
 * bun against live OSRM responses. Parses OSRM driving routes into
 * UK-phrased turn instructions, and provides the distance / speed /
 * off-route maths the background entry point drives from GPS fixes.
 */

export interface NavStep {
  /** UK driving instruction, e.g. "Turn right onto Oxney Road". */
  instruction: string
  /** Lens arrow glyph, e.g. "→". */
  arrow: string
  /** Metres travelled AFTER this step's manoeuvre, to the next one. */
  distanceM: number
  /** Seconds for that travel (OSRM estimate, no live traffic). */
  durationS: number
  /** Road name/ref travelled after the manoeuvre ("" if unnamed). */
  road: string
  /** Manoeuvre point. */
  lat: number
  lng: number
  /** Raw OSRM manoeuvre type, e.g. "turn", "roundabout", "arrive". */
  type: string
}

export interface NavRoute {
  distanceM: number
  durationS: number
  steps: NavStep[]
  /** Route polyline as [lng, lat] pairs (OSRM overview, full). */
  polyline: Array<[number, number]>
}

const EARTH_R = 6371000
export const M_PER_MILE = 1609.344
const YD_PER_M = 1.09361

export function haversineM(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) *
      Math.cos((bLat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)))
}

/**
 * UK distance phrasing: yards (nearest 10) under 0.3 miles, else miles
 * to one decimal. Under ~15 m reads "now" — the manoeuvre is here.
 */
export function formatDistance(m: number, allowNow = true): string {
  if (!Number.isFinite(m)) return "—"
  if (allowNow && m < 15) return "now"
  if (m <= 0) return "0 yd"
  const miles = m / M_PER_MILE
  if (miles < 0.3) {
    const yd = Math.max(10, Math.round((m * YD_PER_M) / 10) * 10)
    return `${yd} yd`
  }
  return `${miles.toFixed(1)} mi`
}

export function formatMiles(m: number): string {
  return `${(m / M_PER_MILE).toFixed(1)} mi`
}

export function formatDuration(s: number): string {
  const mins = Math.max(1, Math.round(s / 60))
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const rest = mins % 60
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`
}

/** Clock time HH:MM (24h) for an ETA timestamp. */
export function formatClock(atMs: number): string {
  const d = new Date(atMs)
  const hh = String(d.getHours()).padStart(2, "0")
  const mm = String(d.getMinutes()).padStart(2, "0")
  return `${hh}:${mm}`
}

const COMPASS = [
  "north", "north-east", "east", "south-east",
  "south", "south-west", "west", "north-west",
]

export function compassPoint(degrees: number): string {
  const idx = Math.round(((degrees % 360) + 360) % 360 / 45) % 8
  return COMPASS[idx]
}

/** Road label from OSRM name/ref: "Oxney Road", "A15", "Oxney Road (A15)". */
export function roadLabel(name?: string, ref?: string): string {
  const n = (name ?? "").trim()
  const r = (ref ?? "").split(";")[0].trim()
  if (n && r && !n.toUpperCase().includes(r.toUpperCase())) return `${n} (${r})`
  return n || r
}

interface OsrmManeuver {
  type?: string
  modifier?: string
  location?: [number, number]
  exit?: number
  bearing_after?: number
}

interface OsrmStep {
  distance?: number
  duration?: number
  name?: string
  ref?: string
  maneuver?: OsrmManeuver
}

function arrowFor(type: string, modifier: string): string {
  if (type === "arrive") return "⚑"
  if (type === "roundabout" || type === "rotary" || type === "roundabout turn") return "⟳"
  if (type === "merge" || type === "on ramp") return "⤒"
  if (type === "depart") return "↑"
  switch (modifier) {
    case "uturn":
      return "↩"
    case "sharp right":
      return "↘"
    case "right":
      return "→"
    case "slight right":
      return "↗"
    case "sharp left":
      return "↙"
    case "left":
      return "←"
    case "slight left":
      return "↖"
    default:
      return "↑"
  }
}

/** UK driving phrasing for one OSRM step. */
export function instructionFor(
  step: OsrmStep,
  destinationName?: string,
): {instruction: string; arrow: string; road: string} {
  const type = step.maneuver?.type ?? "continue"
  const modifier = step.maneuver?.modifier ?? "straight"
  const exit = step.maneuver?.exit
  const road = roadLabel(step.name, step.ref)
  const onto = road ? ` onto ${road}` : ""
  const on = road ? ` on ${road}` : ""
  const arrow = arrowFor(type, modifier)
  let instruction: string

  switch (type) {
    case "depart": {
      // Heading comes from bearing_after; modifier is relative (left/right).
      const bearing = step.maneuver?.bearing_after
      const dir =
        typeof bearing === "number" ? ` ${compassPoint(bearing)}` : ""
      instruction = `Head${dir}${on}`
      break
    }
    case "arrive": {
      const dest = (destinationName ?? "").trim()
      if (modifier === "left" || modifier === "right") {
        instruction = dest
          ? `${dest} is on the ${modifier}`
          : `Your destination is on the ${modifier}`
      } else {
        instruction = dest ? `Arrive at ${dest}` : "Arrive at your destination"
      }
      break
    }
    case "roundabout":
    case "rotary":
    case "roundabout turn": {
      instruction =
        typeof exit === "number" && exit > 0
          ? `At the roundabout take exit ${exit}${onto}`
          : `At the roundabout take the exit${onto}`
      break
    }
    case "exit roundabout":
    case "exit rotary":
      instruction = `Exit the roundabout${onto}`
      break
    case "merge":
      instruction =
        modifier === "left" || modifier === "right"
          ? `Merge ${modifier}${onto}`
          : `Merge${onto}`
      break
    case "on ramp":
      instruction = `Take the slip road${onto}`
      break
    case "off ramp":
      instruction =
        typeof exit === "number" && exit > 0
          ? `Take exit ${exit}${onto}`
          : `Take the exit${onto}`
      break
    case "fork":
      instruction =
        modifier === "left" || modifier === "right" ||
        modifier === "slight left" || modifier === "slight right"
          ? `Keep ${modifier.replace("slight ", "")} at the fork${onto}`
          : `Continue at the fork${onto}`
      break
    case "end of road":
      instruction =
        modifier === "left" || modifier === "right"
          ? `At the end of the road turn ${modifier}${onto}`
          : `At the end of the road continue${onto}`
      break
    case "turn":
      switch (modifier) {
        case "uturn":
          instruction = `Make a U-turn${onto}`
          break
        case "sharp right":
        case "sharp left":
          instruction = `Turn ${modifier}${onto}`
          break
        case "right":
        case "left":
          instruction = `Turn ${modifier}${onto}`
          break
        case "slight right":
        case "slight left":
          instruction = `Bear ${modifier.replace("slight ", "")}${onto}`
          break
        default:
          instruction = `Continue straight${onto}`
      }
      break
    case "new name":
    case "continue":
    case "use lane":
    case "notification":
    default:
      if (modifier === "left" || modifier === "right") {
        instruction = road
          ? `Keep ${modifier} to stay on ${road}`
          : `Keep ${modifier}`
      } else if (
        modifier === "slight left" || modifier === "slight right"
      ) {
        instruction = `Bear ${modifier.replace("slight ", "")}${onto}`
      } else {
        instruction = `Continue${on}`
      }
      break
  }
  return {instruction, arrow, road}
}

/**
 * Parse an OSRM /route/v1/driving response (overview=full,
 * geometries=geojson, steps=true). Returns null when there is no route.
 * Throws only on a structurally broken payload the caller should report.
 */
export function parseRoute(
  json: unknown,
  destinationName?: string,
): NavRoute | null {
  const root = json as {
    code?: string
    routes?: Array<{
      distance?: number
      duration?: number
      geometry?: {coordinates?: Array<[number, number]>}
      legs?: Array<{steps?: OsrmStep[]}>
    }>
  }
  if (!root || root.code !== "Ok" || !root.routes?.length) return null
  const route = root.routes[0]
  const rawSteps = route.legs?.[0]?.steps ?? []
  if (rawSteps.length === 0) return null

  const mapped: NavStep[] = rawSteps.map((s) => {
    const {instruction, arrow, road} = instructionFor(s, destinationName)
    const loc = s.maneuver?.location ?? [0, 0]
    return {
      instruction,
      arrow,
      distanceM: s.distance ?? 0,
      durationS: s.duration ?? 0,
      road,
      lat: loc[1],
      lng: loc[0],
      type: s.maneuver?.type ?? "continue",
    }
  })

  // "Exit the roundabout" steps are noise on a lens: fold their travel
  // into the roundabout step itself, whose instruction already names the
  // exit number and road.
  const steps: NavStep[] = []
  for (const step of mapped) {
    const prev = steps[steps.length - 1]
    if (
      prev &&
      (step.type === "exit roundabout" || step.type === "exit rotary")
    ) {
      prev.distanceM += step.distanceM
      prev.durationS += step.durationS
    } else {
      steps.push(step)
    }
  }

  const coords = route.geometry?.coordinates ?? []
  // Cap the polyline so per-fix off-route checks stay cheap on long routes.
  const MAX_POINTS = 3000
  const stride = Math.max(1, Math.ceil(coords.length / MAX_POINTS))
  const polyline: Array<[number, number]> = []
  for (let i = 0; i < coords.length; i += stride) polyline.push(coords[i])
  if (coords.length > 0 && polyline[polyline.length - 1] !== coords[coords.length - 1]) {
    polyline.push(coords[coords.length - 1])
  }

  return {
    distanceM: route.distance ?? steps.reduce((a, s) => a + s.distanceM, 0),
    durationS: route.duration ?? steps.reduce((a, s) => a + s.durationS, 0),
    steps,
    polyline,
  }
}

/**
 * Shortest distance (m) from a point to the route polyline, using a local
 * equirectangular projection around the point — plenty accurate at the
 * 60 m off-route threshold.
 */
export function distanceToPolylineM(
  lat: number,
  lng: number,
  polyline: Array<[number, number]>,
): number {
  if (polyline.length === 0) return Infinity
  const kx = (Math.PI / 180) * EARTH_R * Math.cos((lat * Math.PI) / 180)
  const ky = (Math.PI / 180) * EARTH_R
  const px = lng * kx
  const py = lat * ky
  let best = Infinity
  for (let i = 0; i < polyline.length; i++) {
    const ax = polyline[i][0] * kx
    const ay = polyline[i][1] * ky
    if (i === polyline.length - 1) {
      best = Math.min(best, Math.hypot(px - ax, py - ay))
      break
    }
    const bx = polyline[i + 1][0] * kx
    const by = polyline[i + 1][1] * ky
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
    const cx = ax + t * dx
    const cy = ay + t * dy
    const d = Math.hypot(px - cx, py - cy)
    if (d < best) best = d
    if (best < 5) break
  }
  return best
}

/**
 * Instant speed (mph) between two fixes, or null when the pair is not
 * trustworthy (too close in time, stale, poor accuracy, GPS jump).
 */
export function speedBetweenMph(
  prev: {lat: number; lng: number; at: number; accuracy?: number},
  next: {lat: number; lng: number; at: number; accuracy?: number},
): number | null {
  const dtS = (next.at - prev.at) / 1000
  if (dtS < 0.8 || dtS > 30) return null
  if ((prev.accuracy ?? 0) > 50 || (next.accuracy ?? 0) > 50) return null
  const distM = haversineM(prev.lat, prev.lng, next.lat, next.lng)
  const mph = (distM / dtS) * 2.23694
  if (mph > 120) return null // GPS jump, not driving
  return mph
}

/** Wrap text to a fixed character width for the lens. */
export function wrapText(text: string, width: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [""]
  const out: string[] = []
  let line = ""
  for (const word of words) {
    if (line.length === 0) {
      line = word
    } else if (line.length + 1 + word.length <= width) {
      line += " " + word
    } else {
      out.push(line)
      line = word
    }
    while (line.length > width) {
      out.push(line.slice(0, width))
      line = line.slice(width)
    }
  }
  if (line) out.push(line)
  return out
}
