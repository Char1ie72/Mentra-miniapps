/**
 * Astro Assistant 2 — background JSContext entry point.
 * Computes tonight's darkness, Moon, ranked DWARF 3 targets and an
 * Open-Meteo cloud forecast from the phone's GPS (or a manual lat/lon),
 * and renders compact pages on the G1 lens.
 * No API keys: Open-Meteo is keyless. Location is only sent to
 * Open-Meteo (rounded to ~1km) to fetch the forecast.
 *
 * Privacy (v1.1.2): no cards, history or recents are saved — tonight,
 * targets and the guide are computed live in memory (recomputed every
 * 5 minutes). The only persisted data is settings (manual lat/lon,
 * use-manual, auto-advance). The cached cloud forecast auto-deletes
 * 10 minutes after it was fetched and is then refetched fresh; a
 * stale phone-compass heading likewise expires after 10 minutes.
 *
 * Galaxy Watch bezel paging (v1.1.0): the G1 Bezel phone companion posts
 * silent notifications titled G1_SCROLL_DOWN / G1_SCROLL_UP (and
 * G1_SCROLL_TOP) when Charlie turns the watch bezel. Watch button
 * (v1.1.1, same bridge): a tap posts G1_TOGGLE = refresh tonight's
 * data/forecast; a long press posts G1_AI = jump to the best target's
 * guide card (again = next target). This miniapp reads phone
 * notifications only to match those command titles — other
 * notifications are ignored, never stored, never shown, never sent
 * anywhere. A bezel turn pages the lens and pauses auto-advance
 * briefly, exactly as in Context Lens. Only the open miniapp receives
 * watch commands; dedupe/debounce are shared with bezel paging.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AppState, Channels, HourForecast, TargetView, WeatherState} from "../shared/channels"
import {
  altAz, compassPoint, darknessWindow, fmtTime, moonInfo, planetRaDec,
  PLANET_NAMES, separationDeg, sunAlt as sunAltDirect, targetWindow,
} from "../shared/astro"
import {CATALOGUE, dwarfHints} from "../shared/catalogue"

const STORAGE = {manualLat: "manualLat", manualLon: "manualLon", useManual: "useManual", autoAdvance: "autoAdvance"} as const
const AUTO_ADVANCE_MS = 8_000
/** Cached forecast / heading auto-delete after this long. */
const CACHE_TTL_MS = 10 * 60_000
const AUTO_PAUSE_MS = 30_000
/** Bezel command notifications are debounced so one turn can't skip pages. */
const WATCH_DEBOUNCE_MS = 250
/** Seconds auto-advance pauses after a bezel page turn (at least). */
const BEZEL_PAUSE_SEC = 30
const NEXT_GESTURES = new Set(["single_tap", "swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
// double_tap is Mentra's host screen-off gesture on the G1 and cannot be
// overridden via this SDK, so it is recorded in the diagnostic but unused.
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])

type WatchCommand = "next" | "prev" | "top" | "toggle" | "ai"

/**
 * Match a bezel command in a notification, exactly as proven by the
 * Watch Scroll Test miniapp and Context Lens: case-insensitive,
 * title + content.
 *   G1_SCROLL_DOWN / G1 NEXT -> next page
 *   G1_SCROLL_UP   / G1 PREV -> previous page
 *   G1_SCROLL_TOP            -> first page
 * Anything else is not a command and is ignored entirely.
 */
function matchWatchCommand(title: string, content: string): WatchCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_TOGGLE")) return "toggle"
  if (haystack.includes("G1_AI")) return "ai"
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>

  let lat: number | null = null
  let lon: number | null = null
  let locationSource: AppState["locationSource"] = "none"
  let manualLat = ""
  let manualLon = ""
  let useManual = false
  let error = ""
  let headingDeg: number | null = null
  let headingUpdatedAt: number | null = null
  let weatherCacheTimer: ReturnType<typeof setTimeout> | null = null
  let selectedId: string | null = null
  let lensPage = 0
  let autoAdvance = true
  let autoPausedUntil = 0
  let lastPageChangeAt = Date.now()
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  /** Brief lens note (e.g. "Refreshing…"), then the page returns. */
  let lensNote = ""
  let lensNoteTimer: ReturnType<typeof setTimeout> | null = null
  /** Throttles watch-tap refreshes so taps can't stack fetches. */
  let lastWatchRefreshAt = 0
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let updatedAt: number | null = null
  let weather: WeatherState = {
    status: "idle", error: "", fetchedAt: null, hours: [],
    currentCloud: null, bestWindow: "", score: null, dewRisk: "",
  }
  let targets: TargetView[] = []
  let tonight = {
    darkStart: null as number | null, darkEnd: null as number | null,
    sunAltNow: null as number | null, moonPhase: "", moonIllumination: null as number | null,
    moonAltNow: null as number | null, moonAzNow: null as number | null, verdict: "",
  }

  // ---- lens -------------------------------------------------------------

  function canvas(): {w: number; h: number} {
    const d = session.capabilities?.display
    return {w: d?.width ?? 576, h: d?.height ?? 288}
  }

  function renderLens(title: string, body: string): void {
    const {w, h} = canvas()
    const titleH = Math.round(h * 0.18)
    void session.display.render([
      {type: "text", id: "title", box: {x: 0, y: 0, w, h: titleH}, text: title},
      {
        type: "text", id: "body",
        box: {x: 0, y: titleH, w, h: h - titleH},
        text: body, style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function lensPages(): {title: string; body: string}[] {
    if (lat === null || lon === null) {
      return [{
        title: "Astro Assistant 2",
        body: "Waiting for location…\nAllow location for Mentra, or set lat/lon in the phone app.",
      }]
    }
    const pages: {title: string; body: string}[] = []
    const dark = tonight.darkStart
      ? `Dark ${fmtTime(new Date(tonight.darkStart))}–${fmtTime(tonight.darkEnd ? new Date(tonight.darkEnd) : null)}`
      : "No full astro darkness tonight"
    const moon = tonight.moonIllumination !== null
      ? `${tonight.moonPhase} ${Math.round(tonight.moonIllumination * 100)}%, alt ${Math.round(tonight.moonAltNow ?? 0)}°`
      : ""
    pages.push({
      title: "Tonight",
      body: [dark, moon, tonight.verdict].filter(Boolean).join("\n"),
    })
    pages.push({
      title: "Cloud forecast",
      body: weather.status === "ok"
        ? [
            weather.currentCloud !== null ? `Now ~${Math.round(weather.currentCloud)}% cloud` : "",
            weather.bestWindow,
            weather.score !== null ? `Clear-sky score ${weather.score}/10` : "",
            weather.dewRisk,
          ].filter(Boolean).join("\n")
        : weather.status === "loading"
          ? "Fetching forecast…"
          : `No forecast (${weather.error || "offline"}). Astronomy below still works.`,
    })
    const top = targets.slice(0, 5)
    pages.push({
      title: "Top targets tonight",
      body: top.length
        ? top.map((t, i) =>
            `${i + 1}. ${t.name}\n   max ${Math.round(t.maxAlt)}° at ${fmtTime(t.transitAt ? new Date(t.transitAt) : null)}`,
          ).join("\n")
        : "No targets well placed tonight.",
    })
    const sel = targets.find((t) => t.id === selectedId) ?? targets[0]
    if (sel) {
      const toTransit = sel.transitAt
        ? Math.round((sel.transitAt - Date.now()) / 60000)
        : null
      pages.push({
        title: sel.name,
        body: [
          `Now: az ${Math.round(sel.azNow)}° ${sel.compass}, alt ${Math.round(sel.altNow)}°`,
          sel.transitAt
            ? `Transit ${fmtTime(new Date(sel.transitAt))} (${toTransit !== null && toTransit >= 0 ? `in ${Math.floor(toTransit / 60)}h ${toTransit % 60}m` : "passed"}), max ${Math.round(sel.maxAlt)}°`
            : "",
          sel.visibleFrom
            ? `Good ${fmtTime(new Date(sel.visibleFrom))}–${fmtTime(sel.visibleTo ? new Date(sel.visibleTo) : null)}`
            : "Not well placed tonight",
          sel.hints[0] ?? "",
        ].filter(Boolean).join("\n"),
      })
    }
    pages.push({
      title: "Phone compass (exp.)",
      body: headingDeg !== null
        ? `Phone heading ${Math.round(headingDeg)}° ${compassPoint(headingDeg)}\n${headingNearest()}\nHold phone pointing where you look.`
        : "No heading yet.\nHold phone in hand, pointing where you look.",
    })
    return pages
  }

  function headingNearest(): string {
    if (headingDeg === null) return ""
    const candidates = targets.filter((t) => t.altNow > 10)
    if (!candidates.length) return "Nothing from the list is up in that direction."
    let best: TargetView | null = null
    let bestSep = Infinity
    for (const t of candidates) {
      const sep = separationDeg({alt: 35, az: headingDeg}, {alt: t.altNow, az: t.azNow})
      if (sep < bestSep) { bestSep = sep; best = t }
    }
    if (!best) return ""
    return `Nearest listed: ${best.name}, az ${Math.round(best.azNow)}° ${best.compass}, alt ${Math.round(best.altNow)}° (~${Math.round(bestSep)}° away)`
  }

  function showLensNote(text: string): void {
    lensNote = text
    if (lensNoteTimer !== null) clearTimeout(lensNoteTimer)
    lensNoteTimer = setTimeout(() => {
      lensNoteTimer = null
      lensNote = ""
      renderCurrentLens()
    }, 2500)
    renderCurrentLens()
  }

  function renderCurrentLens(): void {
    if (lensNote) {
      renderLens("Astro Assistant 2", lensNote)
      return
    }
    const pages = lensPages()
    lensPage = Math.min(Math.max(lensPage, 0), pages.length - 1)
    const p = pages[lensPage]!
    renderLens(`${p.title}  ${lensPage + 1}/${pages.length}${autoAdvance ? " · auto" : ""}`, p.body)
  }

  // ---- state ------------------------------------------------------------

  function snapshot(): AppState {
    return {
      ready: lat !== null,
      error,
      locationSource, lat, lon, manualLat, manualLon,
      darkStart: tonight.darkStart, darkEnd: tonight.darkEnd,
      sunAltNow: tonight.sunAltNow, moonPhase: tonight.moonPhase,
      moonIllumination: tonight.moonIllumination,
      moonAltNow: tonight.moonAltNow, moonAzNow: tonight.moonAzNow,
      verdict: tonight.verdict,
      weather, targets, selectedId,
      headingDeg, headingNearest: headingNearest(),
      lensPage, lensPageCount: lensPages().length, updatedAt,
      autoAdvance, lastInput, lastInputAt,
      lastWatchCommand,
      lastWatchAt,
      watchCount,
      watchNote,
      hasNotificationPermission: session.phone.notifications.hasPermission,
    }
  }

  function push(): void {
    ui.send("state", snapshot())
    renderCurrentLens()
  }

  // ---- astronomy --------------------------------------------------------

  function computeTonight(): void {
    if (lat === null || lon === null) return
    const now = new Date()
    const dark = darknessWindow(now, lat, lon)
    const moon = moonInfo(now)
    const moonPos = altAz(moon.ra, moon.dec, now, lat, lon)
    tonight = {
      darkStart: dark.start?.getTime() ?? null,
      darkEnd: dark.end?.getTime() ?? null,
      sunAltNow: dark.sunAltNow,
      moonPhase: moon.phaseName,
      moonIllumination: moon.illumination,
      moonAltNow: moonPos.alt,
      moonAzNow: moonPos.az,
      verdict: "",
    }

    const views: TargetView[] = []
    for (const t of CATALOGUE) {
      const ra = t.raHours * 15
      const w = targetWindow(ra, t.decDeg, now, lat, lon)
      if (!w.visibleFrom || w.maxAlt < 25) continue
      const hoursVisible = w.visibleTo && w.visibleFrom
        ? (w.visibleTo.getTime() - w.visibleFrom.getTime()) / 3600000 : 0
      // Score: peak altitude, hours usable, brightness, DWARF-friendly size.
      let score = Math.min(w.maxAlt, 80) / 8
      score += Math.min(hoursVisible, 6)
      score += Math.max(0, (9 - t.mag)) * 0.8
      const sizeDeg = t.sizeArcmin / 60
      score += sizeDeg >= 0.3 && sizeDeg <= 2.5 ? 2 : sizeDeg > 2.5 ? 0.5 : 0
      // Favour southern transit for a south-facing garden; penalise
      // targets that only scrape the north.
      const transitAz = w.transit ? altAz(ra, t.decDeg, w.transit, lat, lon).az : 180
      if (transitAz < 60 || transitAz > 300) score -= 2
      // Moon interference: bright Moon nearby hurts faint targets.
      const sep = separationDeg({alt: w.altNow, az: w.azNow}, moonPos)
      if (moonPos.alt > 0 && moon.illumination > 0.5 && sep < 60) score -= 2
      const hints = dwarfHints(t)
      views.push({
        id: t.id, name: t.name, kind: t.type, mag: t.mag, sizeArcmin: t.sizeArcmin,
        altNow: w.altNow, azNow: w.azNow, compass: compassPoint(w.azNow),
        maxAlt: w.maxAlt, transitAt: w.transit?.getTime() ?? null,
        visibleFrom: w.visibleFrom.getTime(), visibleTo: w.visibleTo?.getTime() ?? null,
        score: Math.round(score * 10) / 10,
        hints: [hints.framing, hints.filter, hints.mode, hints.exposure],
      })
    }

    // Moon + bright planets (approximate positions).
    const bodies: {id: string; name: string; ra: number; dec: number; hints: string[]}[] = [
      {id: "MOON", name: `Moon (${moon.phaseName})`, ra: moon.ra, dec: moon.dec,
        hints: ["Tele camera, VIS/IR-cut filter.", "Short subs (auto exposure first); it is very bright.", "Good for detail along the terminator."]},
      ...PLANET_NAMES.map((name) => {
        const p = planetRaDec(name, now)
        return {id: name.toUpperCase(), name, ra: p.ra, dec: p.dec,
          hints: ["Small disc in the DWARF 3 — a fun target, limited detail.", "VIS/IR-cut filter, short subs, gain low.", "Position approximate."]}
      }),
    ]
    for (const b of bodies) {
      const w = targetWindow(b.ra, b.dec, now, lat, lon, 15)
      if (!w.visibleFrom || w.maxAlt < 15) continue
      views.push({
        id: b.id, name: b.name, kind: b.id === "MOON" ? "moon" : "planet",
        mag: null, sizeArcmin: null,
        altNow: w.altNow, azNow: w.azNow, compass: compassPoint(w.azNow),
        maxAlt: w.maxAlt, transitAt: w.transit?.getTime() ?? null,
        visibleFrom: w.visibleFrom.getTime(), visibleTo: w.visibleTo?.getTime() ?? null,
        score: Math.round((Math.min(w.maxAlt, 70) / 10 + 4) * 10) / 10,
        hints: b.hints,
      })
    }

    views.sort((a, b) => b.score - a.score)
    targets = views
    if (!selectedId || !targets.some((t) => t.id === selectedId)) {
      selectedId = targets[0]?.id ?? null
    }
    tonight.verdict = verdictText()
    updatedAt = Date.now()
  }

  function verdictText(): string {
    const bits: string[] = []
    if (weather.status === "ok" && weather.score !== null) {
      bits.push(
        weather.score >= 8 ? "Clear skies likely — great night."
        : weather.score >= 6 ? "Mostly clear — worth setting up."
        : weather.score >= 4 ? "Mixed cloud — grab gaps."
        : weather.score >= 2 ? "Mostly cloudy — poor odds."
        : "Overcast — likely a write-off.",
      )
    }
    if (tonight.moonIllumination !== null && tonight.moonIllumination > 0.75 &&
        (tonight.moonAltNow ?? -1) > 0) {
      bits.push("Bright Moon up: favour clusters/planets or duo-band nebulae.")
    }
    if (targets[0]) bits.push(`Top pick: ${targets[0].name}.`)
    return bits.join(" ")
  }

  // ---- weather (Open-Meteo, keyless) ------------------------------------

  /** Delete a forecast cache older than the TTL. Returns true if it
   *  expired. With refetch, a fresh forecast is fetched straight away
   *  so the lens never sits on stale cloud data. */
  function expireWeatherCache(refetch: boolean): boolean {
    if (weather.fetchedAt === null) return false
    if (Date.now() - weather.fetchedAt < CACHE_TTL_MS) return false
    if (weatherCacheTimer !== null) clearTimeout(weatherCacheTimer)
    weatherCacheTimer = null
    weather = {
      status: "idle", error: "", fetchedAt: null, hours: [],
      currentCloud: null, bestWindow: "", score: null, dewRisk: "",
    }
    computeTonight() // verdict without the stale forecast
    push()
    if (refetch && lat !== null && lon !== null) void fetchWeather()
    return true
  }

  function scheduleWeatherExpiry(): void {
    if (weatherCacheTimer !== null) clearTimeout(weatherCacheTimer)
    weatherCacheTimer = null
    if (weather.fetchedAt === null) return
    const remaining = weather.fetchedAt + CACHE_TTL_MS - Date.now()
    if (remaining <= 0) {
      expireWeatherCache(true)
      return
    }
    const fetchedAt = weather.fetchedAt
    weatherCacheTimer = setTimeout(() => {
      weatherCacheTimer = null
      // Never expire a newer forecast.
      if (weather.fetchedAt !== fetchedAt) return
      expireWeatherCache(true)
    }, remaining)
  }

  /** Expiry sweep for timers missed while backgrounded: stale forecast
   *  and stale compass heading both auto-delete after 10 minutes. */
  function checkCacheExpiry(): void {
    expireWeatherCache(true)
    if (
      headingDeg !== null &&
      headingUpdatedAt !== null &&
      Date.now() - headingUpdatedAt >= CACHE_TTL_MS
    ) {
      headingDeg = null
      headingUpdatedAt = null
      push()
    }
  }

  async function fetchWeather(): Promise<void> {
    if (lat === null || lon === null) return
    // Never show a stale cache while the fresh forecast loads.
    expireWeatherCache(false)
    weather = {...weather, status: "loading", error: ""}
    push()
    try {
      const url =
        "https://api.open-meteo.com/v1/forecast" +
        `?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}` +
        "&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high," +
        "temperature_2m,dew_point_2m,relative_humidity_2m,wind_speed_10m" +
        "&forecast_days=2&timezone=auto"
      const response = await Promise.race([
        fetch(url),
        new Promise<never>((_r, reject) => setTimeout(() => reject(new Error("timeout")), 20000)),
      ])
      if (!response.ok) throw new Error(`Open-Meteo HTTP ${response.status}`)
      const data = (await response.json()) as {
        utc_offset_seconds?: number
        hourly?: Record<string, (number | string)[]>
      }
      const h = data.hourly
      if (!h || !Array.isArray(h.time)) throw new Error("Unexpected forecast shape")
      const offsetMs = (data.utc_offset_seconds ?? 0) * 1000
      const num = (key: string, i: number): number => {
        const v = h[key]?.[i]
        return typeof v === "number" ? v : 0
      }
      const hours: HourForecast[] = (h.time as string[]).map((time, i) => ({
        at: Date.parse(`${time}Z`) - offsetMs,
        cloud: num("cloud_cover", i),
        cloudLow: num("cloud_cover_low", i),
        cloudMid: num("cloud_cover_mid", i),
        cloudHigh: num("cloud_cover_high", i),
        tempC: num("temperature_2m", i),
        dewPointC: num("dew_point_2m", i),
        humidity: num("relative_humidity_2m", i),
        windKmh: num("wind_speed_10m", i),
      }))
      weather = summariseWeather(hours)
      scheduleWeatherExpiry()
    } catch (err) {
      // A failed refetch must not resurrect a stale cache.
      expireWeatherCache(false)
      weather = {
        ...weather, status: "error",
        error: err instanceof Error && err.message === "timeout"
          ? "forecast timed out" : "could not reach Open-Meteo",
      }
    }
    computeTonight()
    push()
  }

  function summariseWeather(allHours: HourForecast[]): WeatherState {
    const now = Date.now()
    const hours = allHours.filter((h) => h.at >= now - 3600000).slice(0, 18)
    // Tonight = dark-ish hours in the next 18h (Sun below -6°), else all.
    const night = lat !== null && lon !== null
      ? hours.filter((h) => {
          const d = new Date(h.at)
          return darknessSunAlt(d) < -6
        })
      : hours
    const pool = night.length >= 3 ? night : hours
    const current = hours[0] ?? null
    // Best clear window: longest run of hours with cloud <= 30%.
    let best: {from: number; to: number; avg: number} | null = null
    let runStart: number | null = null
    for (let i = 0; i <= pool.length; i++) {
      const h = pool[i]
      const clear = h !== undefined && h.cloud <= 30
      if (clear && runStart === null) runStart = i
      if (!clear && runStart !== null) {
        const run = pool.slice(runStart, i)
        const avg = run.reduce((s, x) => s + x.cloud, 0) / run.length
        if (!best || run.length > (best.to - best.from) / 3600000) {
          best = {from: run[0]!.at, to: run[run.length - 1]!.at + 3600000, avg}
        }
        runStart = null
      }
    }
    let bestWindow: string
    if (best) {
      bestWindow = `Clearest ${fmtTime(new Date(best.from))}–${fmtTime(new Date(best.to))}, ~${Math.round(best.avg)}% cloud`
    } else if (pool.length) {
      const minH = pool.reduce((a, b) => (b.cloud < a.cloud ? b : a))
      bestWindow = `Least cloudy ~${fmtTime(new Date(minH.at))} (${Math.round(minH.cloud)}%) — no clear window`
    } else {
      bestWindow = "No forecast hours tonight."
    }
    const avgCloud = pool.length
      ? pool.reduce((s, x) => s + x.cloud, 0) / pool.length : 100
    const score = Math.max(0, Math.min(10, Math.round((100 - avgCloud) / 10)))
    // Dew risk: temp close to dew point during the night pool.
    let dewRisk = ""
    if (pool.length) {
      const minSpread = Math.min(...pool.map((h) => h.tempC - h.dewPointC))
      dewRisk = minSpread <= 1.5
        ? "Dew likely: temp near dew point — heater/shield advised."
        : minSpread <= 3
          ? "Some dew risk later — keep an eye on the lens."
          : "Low dew risk."
    }
    return {
      status: "ok", error: "", fetchedAt: Date.now(), hours,
      currentCloud: current?.cloud ?? null, bestWindow, score, dewRisk,
    }
  }

  function darknessSunAlt(d: Date): number {
    if (lat === null || lon === null) return 0
    // Reuse targetWindow's Sun via a cheap import-free path: sun alt from
    // darknessWindow would rescan; compute directly instead.
    return sunAltDirect(d, lat, lon)
  }

  // ---- location ---------------------------------------------------------

  async function refresh(): Promise<void> {
    error = ""
    if (useManual) {
      const mLat = parseFloat(manualLat)
      const mLon = parseFloat(manualLon)
      if (Number.isFinite(mLat) && Number.isFinite(mLon) &&
          Math.abs(mLat) <= 90 && Math.abs(mLon) <= 180) {
        lat = mLat; lon = mLon; locationSource = "manual"
      } else {
        error = "Manual lat/lon not valid — check Settings."
      }
    } else {
      try {
        const fix = await Promise.race([
          session.location.getOnce(),
          new Promise<never>((_r, reject) => setTimeout(() => reject(new Error("timeout")), 15000)),
        ])
        lat = fix.lat; lon = fix.lng; locationSource = "gps"
      } catch {
        if (lat === null) {
          error = "No GPS fix yet. Allow location for Mentra, or set lat/lon manually in Settings."
        }
      }
    }
    computeTonight()
    push()
    void fetchWeather()
  }

  session.location.onUpdate((fix) => {
    if (useManual) return
    const moved = lat === null || Math.abs(fix.lat - lat) > 0.05 || Math.abs(fix.lng - (lon ?? 0)) > 0.05
    lat = fix.lat; lon = fix.lng; locationSource = "gps"
    if (moved) {
      computeTonight()
      push()
      void fetchWeather()
    }
  })

  let lastHeadingPush = 0
  session.heading.onUpdate((data) => {
    headingDeg = data.degrees
    headingUpdatedAt = Date.now()
    const nowMs = Date.now()
    if (nowMs - lastHeadingPush < 1000) return
    lastHeadingPush = nowMs
    push()
  })

  // ---- input ------------------------------------------------------------

  function setPage(next: number, manual = true, pauseMs = AUTO_PAUSE_MS): void {
    const count = lensPages().length
    lensPage = ((next % count) + count) % count
    lastPageChangeAt = Date.now()
    // Any manual page change pauses hands-free paging for a while so the
    // page Charlie chose stays put while he reads it.
    if (manual) autoPausedUntil = Date.now() + pauseMs
    push()
  }

  function recordInput(kind: string): void {
    lastInput = kind
    lastInputAt = Date.now()
  }

  function toggleAutoAdvance(): void {
    autoAdvance = !autoAdvance
    autoPausedUntil = 0
    lastPageChangeAt = Date.now()
    void session.storage.set(STORAGE.autoAdvance, autoAdvance ? "1" : "0").catch(() => undefined)
    push()
  }

  // Hands-free paging: the G1 lens is a fixed text wall (no scrolling),
  // so pages turn themselves every few seconds unless paused/toggled off.
  setInterval(() => {
    if (!autoAdvance) return
    const now = Date.now()
    if (now < autoPausedUntil) return
    if (now - lastPageChangeAt < AUTO_ADVANCE_MS) return
    if (lensPages().length < 2) return
    setPage(lensPage + 1, false)
  }, 1_000)

  // The G1 has no physical button — temple touchpads only — so taps are
  // the primary input. Subscribe unfiltered and map every gesture name
  // Mentra might deliver; unknown kinds still show in the phone-UI
  // diagnostic so we can see exactly what the glasses send.
  session.input.onTouch((data) => {
    recordInput(data.kind)
    if (NEXT_GESTURES.has(data.kind)) {
      setPage(lensPage + 1)
    } else if (PREV_GESTURES.has(data.kind)) {
      setPage(lensPage - 1)
    } else if (data.kind === "long_press") {
      autoPausedUntil = Date.now() + AUTO_PAUSE_MS
      void refresh()
    } else if (data.kind === "triple_tap") {
      toggleAutoAdvance()
    } else {
      push() // surface the unknown kind in the diagnostic line
    }
  })

  // Kept for glasses that do have a physical button.
  session.input.onButtonPress((data) => {
    recordInput(data.pressType === "long" ? "button_long" : "button_short")
    if (data.pressType === "long") {
      autoPausedUntil = Date.now() + AUTO_PAUSE_MS
      void refresh()
    } else {
      setPage(lensPage + 1)
    }
  })

  // ---- Galaxy Watch bezel paging ----------------------------------------
  // Chain (proven end to end 2026-12-17): watch bezel -> G1 Bezel watch
  // app -> G1 Bezel phone companion posts a silent notification titled
  // G1_SCROLL_DOWN / G1_SCROLL_UP -> here. Identical notificationIds are
  // deduped and commands debounced by 250ms, as in Context Lens.
  // A bezel turn pages the lens via the existing setPage and pauses
  // auto-advance for at least BEZEL_PAUSE_SEC so the chosen page stays
  // put while Charlie reads it.

  function applyWatchCommand(command: WatchCommand): void {
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    if (command === "toggle") {
      // Watch button tap: refresh tonight's data/forecast (same as the
      // phone Refresh button). Throttled so repeated taps can't stack
      // GPS/weather fetches; auto-advance pauses so the refreshed page
      // stays put to be read.
      const now = Date.now()
      autoPausedUntil = now + Math.max(AUTO_PAUSE_MS, BEZEL_PAUSE_SEC * 1000)
      if (now - lastWatchRefreshAt < 5000) {
        watchNote = "refresh already running"
        showLensNote("Refreshing tonight…")
        push()
        return
      }
      lastWatchRefreshAt = now
      watchNote = "refreshing tonight + forecast"
      showLensNote("Refreshing tonight…")
      void refresh()
      push()
      return
    }
    if (command === "ai") {
      // Watch button long press: jump to the best target's guide card;
      // pressing again while on a guide card steps to the next target
      // (cycling the top 5). Auto-advance pauses to read it.
      computeTonight()
      if (targets.length === 0) {
        watchNote = "no targets well placed tonight"
        showLensNote("No targets well placed tonight")
        push()
        return
      }
      const guidePage = 3
      const topCount = Math.min(targets.length, 5)
      const current = targets.findIndex((t) => t.id === selectedId)
      const index =
        lensPage === guidePage && current >= 0 && current < topCount
          ? (current + 1) % topCount
          : 0
      selectedId = targets[index]!.id
      lensPage = guidePage
      lastPageChangeAt = Date.now()
      autoPausedUntil = Date.now() + Math.max(AUTO_PAUSE_MS, BEZEL_PAUSE_SEC * 1000)
      watchNote = `target ${index + 1}/${topCount}: ${targets[index]!.name}`
      push()
      return
    }
    const count = lensPages().length
    const target =
      command === "next" ? lensPage + 1 : command === "prev" ? lensPage - 1 : 0
    const wrapped = ((target % count) + count) % count
    watchNote = `page ${wrapped + 1}/${count}`
    // Pause auto-advance for at least BEZEL_PAUSE_SEC after a bezel turn
    // (never shorten the existing manual pause).
    const pauseMs = Math.max(AUTO_PAUSE_MS, BEZEL_PAUSE_SEC * 1000)
    setPage(target, true, pauseMs)
  }

  session.phone.notifications.on((data) => {
    const command = matchWatchCommand(data.title ?? "", data.content ?? "")
    if (!command) return // not ours: ignore, store nothing
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) {
      return // duplicate delivery of the same command
    }
    if (data.notificationId) {
      // Cap the dedupe set; old ids will not be redelivered.
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (now - lastWatchCommandAt < WATCH_DEBOUNCE_MS) return
    lastWatchCommandAt = now
    applyWatchCommand(command)
  })

  // ---- UI commands --------------------------------------------------------

  ui.onOpen(() => {
    checkCacheExpiry()
    push()
  })
  ui.on("request-state", () => {
    checkCacheExpiry()
    push()
  })
  ui.on("refresh", () => void refresh())
  ui.on("next-page", () => setPage(lensPage + 1))
  ui.on("prev-page", () => setPage(lensPage - 1))
  ui.on("toggle-auto-advance", () => toggleAutoAdvance())
  ui.on("select-target", ({id}) => {
    selectedId = id
    lensPage = 3 // target guide page
    lastPageChangeAt = Date.now()
    autoPausedUntil = Date.now() + AUTO_PAUSE_MS
    computeTonight()
    push()
  })
  ui.on("save-manual-location", ({lat: la, lon: lo}) => {
    manualLat = la.trim(); manualLon = lo.trim(); useManual = true
    void session.storage.setMultiple({
      [STORAGE.manualLat]: manualLat, [STORAGE.manualLon]: manualLon,
      [STORAGE.useManual]: "1",
    }).catch(() => undefined)
    void refresh()
  })
  ui.on("use-gps", () => {
    useManual = false
    void session.storage.setMultiple({[STORAGE.useManual]: ""}).catch(() => undefined)
    void refresh()
  })

  // Periodic recompute so alt/az and "now" stay honest during a session.
  setInterval(() => {
    checkCacheExpiry()
    if (lat !== null) {
      computeTonight()
      push()
    }
  }, 5 * 60_000)

  try {
    const stored = await session.storage.getAll()
    manualLat = stored[STORAGE.manualLat] ?? ""
    manualLon = stored[STORAGE.manualLon] ?? ""
    useManual = stored[STORAGE.useManual] === "1" && manualLat !== ""
    autoAdvance = stored[STORAGE.autoAdvance] !== "0" // default on
  } catch {
    // First run: GPS defaults.
  }
  push()
  await refresh()
})

