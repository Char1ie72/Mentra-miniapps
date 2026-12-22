/**
 * Overhead Lens — pure flight logic (no Mentra SDK, no DOM), shared by
 * the background layer and the unit tests.
 *
 * Data shape: adsb.lol v2 point endpoint
 *   GET https://api.adsb.lol/v2/point/{lat}/{lon}/{radius_nm}
 * returning {ac: [...]} with per-aircraft fields flight, r, t, desc,
 * ownOp, alt_baro (feet or the string "ground"), gs (knots), track
 * (degrees from north), baro_rate (ft/min), lat, lon, hex. Every field
 * is optional in practice, so parsing is defensive throughout.
 *
 * Prediction is a straight-line closest point of approach (CPA) from
 * current position + track + ground speed. Aircraft turn, climb and
 * descend, so this is a "might pass overhead soon" hint, not a promise.
 */

export const KNOTS_TO_MPH = 1.15078
const EARTH_RADIUS_MI = 3958.8
const DEG = Math.PI / 180

/** "Overhead soon" thresholds. */
export const OVERHEAD_MAX_CPA_MI = 3
export const OVERHEAD_MAX_ETA_MIN = 10
/** Below this ground speed a CPA time is meaningless (hover / taxi). */
const MIN_CPA_SPEED_MPH = 30

export interface Aircraft {
  hex: string
  /** Callsign, trimmed, e.g. "RYR1234". May be "". */
  flight: string
  /** Registration, e.g. "EI-XXX". May be "". */
  registration: string
  /** ICAO type code, e.g. "B738". May be "". */
  typeCode: string
  /** Type description from the feed, e.g. "BOEING 737-800". May be "". */
  desc: string
  /** Registered owner/operator from the feed. May be "". */
  ownOp: string
  /** Barometric altitude in feet; null when unknown or on the ground. */
  altFt: number | null
  onGround: boolean
  /** Ground speed in mph; null when unknown. */
  speedMph: number | null
  /** Track in degrees from north; null when unknown. */
  trackDeg: number | null
  /** Vertical rate in ft/min; null when unknown. */
  baroRateFpm: number | null
  lat: number
  lon: number
}

export interface Prediction {
  /** Current distance from the user, miles. */
  distanceMi: number
  /** Compass bearing from the user to the aircraft now, degrees. */
  bearingDeg: number
  /**
   * Minutes until closest approach; null when it cannot be predicted
   * (no speed/track, too slow, or already moving away).
   */
  etaMin: number | null
  /** Distance at closest (future) approach, miles. */
  cpaMi: number
  /** Compass point of the closest-approach point from the user. */
  cpaSide: string
  overheadSoon: boolean
}

export interface RankedAircraft {
  aircraft: Aircraft
  prediction: Prediction
  carrier: string
  typeLabel: string
  title: string
}

// ---- defensive parsing ----------------------------------------------------

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

export function parseAircraft(raw: unknown): Aircraft | null {
  if (typeof raw !== "object" || raw === null) return null
  const a = raw as Record<string, unknown>
  const lat = asNumber(a.lat)
  const lon = asNumber(a.lon)
  if (lat === null || lon === null) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  const altRaw = a.alt_baro
  const onGround = altRaw === "ground"
  const gsKt = asNumber(a.gs)
  const track = asNumber(a.track)
  return {
    hex: asString(a.hex).toLowerCase(),
    flight: asString(a.flight).toUpperCase(),
    registration: asString(a.r).toUpperCase(),
    typeCode: asString(a.t).toUpperCase(),
    desc: asString(a.desc),
    ownOp: asString(a.ownOp),
    altFt: onGround ? null : asNumber(altRaw),
    onGround,
    speedMph: gsKt === null ? null : gsKt * KNOTS_TO_MPH,
    trackDeg: track === null ? null : ((track % 360) + 360) % 360,
    baroRateFpm: asNumber(a.baro_rate),
    lat,
    lon,
  }
}

/** Parse an adsb.lol point response; ground traffic is dropped. */
export function parseFeed(json: unknown): Aircraft[] {
  if (typeof json !== "object" || json === null) return []
  const root = json as Record<string, unknown>
  const list = Array.isArray(root.ac)
    ? root.ac
    : Array.isArray(root.aircraft)
      ? root.aircraft
      : []
  const out: Aircraft[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const ac = parseAircraft(item)
    if (!ac || ac.onGround) continue
    const key = ac.hex || `${ac.flight}|${ac.lat}|${ac.lon}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(ac)
  }
  return out
}

// ---- carrier + type labels --------------------------------------------------

const CARRIERS: Record<string, string> = {
  RYR: "Ryanair",
  EZY: "easyJet",
  EJU: "easyJet Europe",
  BAW: "British Airways",
  WZZ: "Wizz Air",
  WMT: "Wizz Air Malta",
  TOM: "TUI Airways",
  EXS: "Jet2",
  LOG: "Loganair",
  EIN: "Aer Lingus",
  VIR: "Virgin Atlantic",
  KLM: "KLM",
  DLH: "Lufthansa",
  AFR: "Air France",
  IBE: "Iberia",
  VLG: "Vueling",
  SAS: "SAS",
  FIN: "Finnair",
  LOT: "LOT Polish",
  THY: "Turkish Airlines",
  UAE: "Emirates",
  QTR: "Qatar Airways",
  ETD: "Etihad",
  AAL: "American Airlines",
  DAL: "Delta",
  UAL: "United Airlines",
  ACA: "Air Canada",
  ICE: "Icelandair",
  NAX: "Norwegian",
  SWR: "SWISS",
  AUA: "Austrian",
  TAP: "TAP Air Portugal",
  AEE: "Aegean",
  PGT: "Pegasus",
  SXS: "SunExpress",
  CLX: "Cargolux",
  FDX: "FedEx",
  UPS: "UPS",
  DHL: "DHL",
  BCS: "DHL Air UK",
  RRR: "RAF",
  ASCOT: "RAF",
}

/** Carrier from the callsign prefix, falling back to the feed's owner. */
export function carrierFor(ac: Aircraft): string {
  const prefix = ac.flight.replace(/[^A-Z]/g, "").slice(0, 3)
  if (prefix && CARRIERS[prefix]) return CARRIERS[prefix]
  if (ac.ownOp) return titleCase(ac.ownOp)
  return ""
}

const TYPE_LABELS: Record<string, string> = {
  B731: "737-100", B732: "737-200", B733: "737-300", B734: "737-400",
  B735: "737-500", B736: "737-600", B737: "737-700", B738: "737-800",
  B739: "737-900", B37M: "737 MAX 7", B38M: "737 MAX 8", B39M: "737 MAX 9",
  B752: "757-200", B753: "757-300", B762: "767-200", B763: "767-300",
  B764: "767-400", B772: "777-200", B773: "777-300", B77L: "777-200LR",
  B77W: "777-300ER", B788: "787-8", B789: "787-9", B78X: "787-10",
  B744: "747-400", B748: "747-8",
  A318: "A318", A319: "A319", A320: "A320", A321: "A321",
  A19N: "A319neo", A20N: "A320neo", A21N: "A321neo",
  A332: "A330-200", A333: "A330-300", A339: "A330-900neo",
  A343: "A340-300", A346: "A340-600", A359: "A350-900", A35K: "A350-1000",
  A388: "A380-800", BCS1: "A220-100", BCS3: "A220-300",
  E170: "E170", E190: "E190", E195: "E195", E75L: "E175", E290: "E190-E2",
  E295: "E195-E2", AT72: "ATR 72", AT76: "ATR 72-600", DH8D: "Dash 8 Q400",
  CRJ9: "CRJ900", CRJX: "CRJ1000", C172: "Cessna 172", C152: "Cessna 152",
  PA28: "Piper PA-28", SR22: "Cirrus SR22", DA40: "Diamond DA40",
  H25B: "Hawker 800", GLF6: "Gulfstream G650", CL60: "Challenger 600",
  A400: "A400M", C17: "C-17 Globemaster", K35R: "KC-135", EUFI: "Typhoon",
  F35: "F-35", HAWK: "Hawk", T2H: "Hawk T2",
}

function titleCase(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase())
    .replace(/\b(Boeing|Airbus|Embraer|Cessna|Piper|Beechcraft)\b/g, "$1")
}

/** Friendly type label: feed description first, then the type code. */
export function typeLabelFor(ac: Aircraft): string {
  if (ac.desc) {
    // Feed descriptions are shouty, e.g. "BOEING 737-800" / "AIRBUS A320".
    // Drop the maker when a carrier name already leads the line.
    let desc = titleCase(ac.desc)
    desc = desc.replace(/^(Boeing|Airbus|Embraer)\s+/i, "")
    if (desc) return desc
  }
  if (ac.typeCode && TYPE_LABELS[ac.typeCode]) return TYPE_LABELS[ac.typeCode]
  return ac.typeCode
}

export function titleFor(ac: Aircraft): string {
  const carrier = carrierFor(ac)
  const type = typeLabelFor(ac)
  if (carrier && type) return `${carrier} ${type}`
  if (carrier) return carrier
  if (type) return type
  return ac.flight || ac.registration || "Aircraft"
}

// ---- CPA prediction ---------------------------------------------------------

/** Local tangent-plane offset of (lat, lon) from the user, in miles. */
export function offsetMi(
  userLat: number,
  userLon: number,
  lat: number,
  lon: number,
): {east: number; north: number} {
  let dLon = lon - userLon
  if (dLon > 180) dLon -= 360
  if (dLon < -180) dLon += 360
  return {
    east: EARTH_RADIUS_MI * Math.cos(userLat * DEG) * dLon * DEG,
    north: EARTH_RADIUS_MI * (lat - userLat) * DEG,
  }
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]

export function compassPoint(bearingDeg: number): string {
  const idx = Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8
  return COMPASS[idx]
}

export function predict(
  userLat: number,
  userLon: number,
  ac: Aircraft,
): Prediction {
  const p = offsetMi(userLat, userLon, ac.lat, ac.lon)
  const distanceMi = Math.hypot(p.east, p.north)
  const bearingDeg =
    ((Math.atan2(p.east, p.north) / DEG) % 360 + 360) % 360

  let etaMin: number | null = null
  let cpaMi = distanceMi
  let cpaEast = p.east
  let cpaNorth = p.north

  const speed = ac.speedMph
  if (speed !== null && ac.trackDeg !== null && speed >= MIN_CPA_SPEED_MPH) {
    const vEast = speed * Math.sin(ac.trackDeg * DEG)
    const vNorth = speed * Math.cos(ac.trackDeg * DEG)
    const v2 = vEast * vEast + vNorth * vNorth
    // Time (hours) of closest approach: t = -(p . v) / |v|^2.
    const tHours = -(p.east * vEast + p.north * vNorth) / v2
    if (tHours >= 0) {
      etaMin = tHours * 60
      cpaEast = p.east + vEast * tHours
      cpaNorth = p.north + vNorth * tHours
      cpaMi = Math.hypot(cpaEast, cpaNorth)
    }
    // tHours < 0: closest approach is in the past — moving away.
    // etaMin stays null and cpaMi stays the current distance.
  } else if (distanceMi <= OVERHEAD_MAX_CPA_MI && speed !== null) {
    // Slow or hovering but already (nearly) overhead.
    etaMin = 0
  }

  const cpaBearing =
    ((Math.atan2(cpaEast, cpaNorth) / DEG) % 360 + 360) % 360
  return {
    distanceMi,
    bearingDeg,
    etaMin,
    cpaMi,
    cpaSide: compassPoint(cpaBearing),
    overheadSoon:
      etaMin !== null &&
      etaMin <= OVERHEAD_MAX_ETA_MIN &&
      cpaMi <= OVERHEAD_MAX_CPA_MI,
  }
}

/**
 * Rank a feed for display: "overhead soon" aircraft soonest-first, plus
 * the nearest other aircraft (for the nothing-overhead line).
 */
export function rankAircraft(
  userLat: number,
  userLon: number,
  list: Aircraft[],
): {overhead: RankedAircraft[]; nearest: RankedAircraft | null} {
  const ranked: RankedAircraft[] = list.map((ac) => ({
    aircraft: ac,
    prediction: predict(userLat, userLon, ac),
    carrier: carrierFor(ac),
    typeLabel: typeLabelFor(ac),
    title: titleFor(ac),
  }))
  const overhead = ranked
    .filter((r) => r.prediction.overheadSoon)
    .sort(
      (a, b) =>
        (a.prediction.etaMin ?? Infinity) - (b.prediction.etaMin ?? Infinity) ||
        a.prediction.cpaMi - b.prediction.cpaMi,
    )
  const nearest =
    ranked
      .filter((r) => !r.prediction.overheadSoon)
      .sort((a, b) => a.prediction.distanceMi - b.prediction.distanceMi)[0] ??
    null
  return {overhead, nearest}
}

// ---- formatting -------------------------------------------------------------

export function formatAltFt(altFt: number | null): string {
  if (altFt === null) return "alt ?"
  return `${Math.round(altFt).toLocaleString("en-GB")} ft`
}

export function formatSpeedMph(speedMph: number | null): string {
  if (speedMph === null) return "speed ?"
  return `${Math.round(speedMph)} mph`
}

export function formatEta(etaMin: number | null): string {
  if (etaMin === null) return "not heading overhead"
  if (etaMin < 0.75) return "Overhead now"
  if (etaMin < 1.5) return "Overhead in ~1 min"
  return `Overhead in ${Math.round(etaMin)} min`
}

export function formatPasses(pred: Prediction): string {
  if (pred.cpaMi < 0.3) return "Passes overhead"
  const mi = pred.cpaMi < 10 ? pred.cpaMi.toFixed(1) : `${Math.round(pred.cpaMi)}`
  return `Passes ${mi} mi ${pred.cpaSide}`
}

const LENS_WRAP = 46

function clip(line: string, max = LENS_WRAP): string {
  return line.length > max ? line.slice(0, max - 1) + "…" : line
}

/**
 * One aircraft as exactly 5 lens lines (page indicator rides the last
 * line, per the G1 5-line convention).
 */
export function lensLines(
  ranked: RankedAircraft,
  page: number,
  pageCount: number,
): string[] {
  const ac = ranked.aircraft
  const pred = ranked.prediction
  const vertical =
    ac.baroRateFpm !== null && Math.abs(ac.baroRateFpm) >= 500
      ? ac.baroRateFpm > 0
        ? " climbing"
        : " descending"
      : ""
  const ids = [ac.flight, ac.registration].filter(Boolean).join(" ")
  const indicator = pageCount > 1 ? ` ${page + 1}/${pageCount}` : ""
  return [
    clip(ranked.title),
    clip(formatEta(pred.etaMin)),
    clip(formatPasses(pred)),
    clip(
      `${formatAltFt(ac.altFt)} - ${formatSpeedMph(ac.speedMph)}${vertical}`,
    ),
    clip(`${ids || ac.hex.toUpperCase()}${indicator}`),
  ]
}

export function nearestLine(ranked: RankedAircraft): string {
  const pred = ranked.prediction
  const mi =
    pred.distanceMi < 10
      ? pred.distanceMi.toFixed(1)
      : `${Math.round(pred.distanceMi)}`
  return clip(
    `Nearest: ${ranked.title} ${mi} mi ${compassPoint(pred.bearingDeg)}`,
  )
}
