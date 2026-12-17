/**
 * Low-precision astronomy maths, implemented in-app (no dependencies).
 * Accuracy is planning-grade: Sun/Moon/planet positions to roughly a
 * degree or better, fixed-star alt/az to arcminutes. Good enough to plan
 * a DWARF 3 session; not for pointing a mount.
 * Algorithms: standard Meeus-style low-precision formulae and JPL
 * approximate Keplerian elements for the planets.
 */

const DEG = Math.PI / 180
export const norm360 = (d: number): number => ((d % 360) + 360) % 360
const sinD = (d: number) => Math.sin(d * DEG)
const cosD = (d: number) => Math.cos(d * DEG)
const tanD = (d: number) => Math.tan(d * DEG)

export function julianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5
}

/** Greenwich mean sidereal time, degrees. */
export function gmstDeg(date: Date): number {
  const jd = julianDay(date)
  const t = (jd - 2451545.0) / 36525
  return norm360(
    280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * t * t,
  )
}

export function lstDeg(date: Date, lonDeg: number): number {
  return norm360(gmstDeg(date) + lonDeg)
}

export interface AltAz {
  alt: number
  az: number // 0=N, 90=E, 180=S
}

/** Equatorial (RA/Dec degrees) to horizontal for an observer. */
export function altAz(
  raDeg: number,
  decDeg: number,
  date: Date,
  latDeg: number,
  lonDeg: number,
): AltAz {
  const ha = norm360(lstDeg(date, lonDeg) - raDeg)
  const haSigned = ha > 180 ? ha - 360 : ha
  const alt = Math.asin(
    sinD(decDeg) * sinD(latDeg) +
      cosD(decDeg) * cosD(latDeg) * cosD(haSigned),
  ) / DEG
  const az = norm360(
    Math.atan2(
      sinD(haSigned),
      cosD(haSigned) * sinD(latDeg) - tanD(decDeg) * cosD(latDeg),
    ) / DEG + 180,
  )
  return {alt, az}
}

const OBLIQUITY = 23.439

function eclipticToEquatorial(lon: number, lat: number): {ra: number; dec: number} {
  const ra = norm360(
    Math.atan2(
      sinD(lon) * cosD(OBLIQUITY) - tanD(lat) * sinD(OBLIQUITY),
      cosD(lon),
    ) / DEG,
  )
  const dec =
    Math.asin(
      sinD(lat) * cosD(OBLIQUITY) + cosD(lat) * sinD(OBLIQUITY) * sinD(lon),
    ) / DEG
  return {ra, dec}
}

/** Sun's apparent RA/Dec (low precision, ~0.01°). */
export function sunRaDec(date: Date): {ra: number; dec: number; eclipticLon: number} {
  const n = julianDay(date) - 2451545.0
  const meanLon = norm360(280.46 + 0.9856474 * n)
  const anomaly = norm360(357.528 + 0.9856003 * n)
  const eclipticLon = norm360(
    meanLon + 1.915 * sinD(anomaly) + 0.02 * sinD(2 * anomaly),
  )
  return {...eclipticToEquatorial(eclipticLon, 0), eclipticLon}
}

export function sunAlt(date: Date, lat: number, lon: number): number {
  const s = sunRaDec(date)
  return altAz(s.ra, s.dec, date, lat, lon).alt
}

export interface MoonInfo {
  ra: number
  dec: number
  /** 0..1 fraction illuminated. */
  illumination: number
  /** Days since new moon, approx. */
  ageDays: number
  phaseName: string
}

/** Moon RA/Dec + phase (low precision, ~0.3°). */
export function moonInfo(date: Date): MoonInfo {
  const n = julianDay(date) - 2451545.0
  const meanLon = norm360(218.316 + 13.176396 * n)
  const anomaly = norm360(134.963 + 13.064993 * n)
  const argLat = norm360(93.272 + 13.22935 * n)
  const lon = meanLon + 6.289 * sinD(anomaly)
  const lat = 5.128 * sinD(argLat)
  const {ra, dec} = eclipticToEquatorial(lon, lat)
  const sun = sunRaDec(date)
  const elongation = norm360(lon - sun.eclipticLon)
  const illumination = (1 - cosD(elongation)) / 2
  const ageDays = (elongation / 360) * 29.53059
  const names = [
    "New Moon", "Waxing Crescent", "First Quarter", "Waxing Gibbous",
    "Full Moon", "Waning Gibbous", "Last Quarter", "Waning Crescent",
  ]
  const phaseName = names[Math.floor(((elongation + 22.5) % 360) / 45)] ?? "Moon"
  return {ra, dec, illumination, ageDays, phaseName}
}

// JPL approximate Keplerian elements (J2000 + rates per Julian century):
// a (AU), e, I (deg), L (deg), longitude of perihelion (deg), longitude of node (deg)
const PLANETS: Record<string, {el: number[]; rate: number[]}> = {
  Mercury: {el: [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593],
    rate: [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]},
  Venus: {el: [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255],
    rate: [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]},
  Earth: {el: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0],
    rate: [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]},
  Mars: {el: [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
    rate: [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]},
  Jupiter: {el: [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
    rate: [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]},
  Saturn: {el: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
    rate: [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]},
}

function heliocentric(name: string, date: Date): {x: number; y: number; z: number} {
  const p = PLANETS[name]!
  const t = (julianDay(date) - 2451545.0) / 36525
  const [a, e, inc, L, peri, node] = p.el.map((v, i) => v + (p.rate[i] ?? 0) * t) as
    [number, number, number, number, number, number]
  const argPeri = peri - node
  const meanAnomaly = norm360(L - peri)
  // Solve Kepler's equation (degrees) by iteration.
  let E = meanAnomaly + e / DEG * sinD(meanAnomaly)
  for (let i = 0; i < 8; i++) {
    E = E - (E - e / DEG * sinD(E) - meanAnomaly) / (1 - e * cosD(E))
  }
  const xp = a * (cosD(E) - e)
  const yp = a * Math.sqrt(1 - e * e) * sinD(E)
  const cw = cosD(argPeri), sw = sinD(argPeri)
  const cO = cosD(node), sO = sinD(node)
  const ci = cosD(inc), si = sinD(inc)
  return {
    x: (cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp,
    y: (cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp,
    z: sw * si * xp + cw * si * yp,
  }
}

/** Approximate geocentric RA/Dec for a bright planet. */
export function planetRaDec(name: string, date: Date): {ra: number; dec: number} {
  const p = heliocentric(name, date)
  const earth = heliocentric("Earth", date)
  const x = p.x - earth.x, y = p.y - earth.y, z = p.z - earth.z
  const lon = norm360(Math.atan2(y, x) / DEG)
  const lat = Math.atan2(z, Math.hypot(x, y)) / DEG
  return eclipticToEquatorial(lon, lat)
}

export const PLANET_NAMES = ["Venus", "Mars", "Jupiter", "Saturn"]

export interface DarknessWindow {
  /** Astronomical dusk (Sun below -18°) tonight, if it occurs. */
  start: Date | null
  /** Astronomical dawn tomorrow morning, if it occurs. */
  end: Date | null
  /** Sun altitude right now. */
  sunAltNow: number
}

/**
 * Find tonight's astronomical darkness by scanning Sun altitude from
 * local noon today to local noon tomorrow (5-minute steps, refined by
 * bisection). Handles summer nights with no true darkness (nulls).
 */
export function darknessWindow(now: Date, lat: number, lon: number): DarknessWindow {
  const noon = new Date(now)
  noon.setHours(12, 0, 0, 0)
  if (now.getHours() < 12) noon.setDate(noon.getDate() - 1)
  const stepMs = 5 * 60_000
  let start: Date | null = null
  let end: Date | null = null
  let prevT = noon.getTime()
  let prevAlt = sunAlt(new Date(prevT), lat, lon)
  for (let t = prevT + stepMs; t <= noon.getTime() + 24 * 3600_000; t += stepMs) {
    const alt = sunAlt(new Date(t), lat, lon)
    if (prevAlt >= -18 && alt < -18 && !start) {
      start = bisectSunAlt(prevT, t, lat, lon)
    } else if (prevAlt < -18 && alt >= -18 && start && !end) {
      end = bisectSunAlt(prevT, t, lat, lon)
    }
    prevT = t
    prevAlt = alt
  }
  return {start, end, sunAltNow: sunAlt(now, lat, lon)}
}

function bisectSunAlt(t0: number, t1: number, lat: number, lon: number): Date {
  let a = t0, b = t1
  const aBelow = sunAlt(new Date(a), lat, lon) < -18
  for (let i = 0; i < 24; i++) {
    const mid = (a + b) / 2
    if ((sunAlt(new Date(mid), lat, lon) < -18) === aBelow) a = mid
    else b = mid
  }
  return new Date((a + b) / 2)
}

export interface TargetWindow {
  transit: Date | null
  maxAlt: number
  /** First/last time tonight above minAlt during darkness (approx). */
  visibleFrom: Date | null
  visibleTo: Date | null
  altNow: number
  azNow: number
}

/**
 * Scan tonight (noon-to-noon) for a fixed target: transit, peak altitude,
 * and the window where it is above minAlt while the Sun is below -12°
 * (nautical darkness — usable for imaging even before full astro dark).
 */
export function targetWindow(
  raDeg: number,
  decDeg: number,
  now: Date,
  lat: number,
  lon: number,
  minAlt = 25,
): TargetWindow {
  const noon = new Date(now)
  noon.setHours(12, 0, 0, 0)
  if (now.getHours() < 12) noon.setDate(noon.getDate() - 1)
  const stepMs = 10 * 60_000
  let maxAlt = -90
  let transit: Date | null = null
  let visibleFrom: Date | null = null
  let visibleTo: Date | null = null
  for (let t = noon.getTime(); t <= noon.getTime() + 24 * 3600_000; t += stepMs) {
    const d = new Date(t)
    const {alt} = altAz(raDeg, decDeg, d, lat, lon)
    if (alt > maxAlt) {
      maxAlt = alt
      transit = d
    }
    if (alt >= minAlt && sunAlt(d, lat, lon) < -12) {
      if (!visibleFrom) visibleFrom = d
      visibleTo = d
    }
  }
  const nowPos = altAz(raDeg, decDeg, now, lat, lon)
  return {transit, maxAlt, visibleFrom, visibleTo, altNow: nowPos.alt, azNow: nowPos.az}
}

export function compassPoint(az: number): string {
  const pts = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
  return pts[Math.floor(((norm360(az) + 11.25) % 360) / 22.5)] ?? "N"
}

/** Angular separation in degrees between two alt/az points. */
export function separationDeg(a: AltAz, b: AltAz): number {
  const c = sinD(a.alt) * sinD(b.alt) + cosD(a.alt) * cosD(b.alt) * cosD(a.az - b.az)
  return Math.acos(Math.max(-1, Math.min(1, c))) / DEG
}

export function fmtTime(d: Date | null): string {
  if (!d) return "—"
  return d.toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"})
}
