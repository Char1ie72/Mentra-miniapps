/**
 * Overhead Lens — background JSContext entry point.
 *
 * Aircraft that might pass overhead soon, one per lens page (5 lines),
 * from the keyless adsb.lol feed. Polling and GPS run ONLY between an
 * explicit Start and Stop (phone button or Galaxy Watch button tap via
 * G1_TOGGLE); the app never starts by itself. Watch long press
 * (G1_AI) refreshes now; the rotating bezel (G1_SCROLL_*) pages the
 * list and auto-returns to the soonest aircraft after 15 s, or at once
 * when a new sooner aircraft appears. Temple taps are not delivered to
 * miniapps on Charlie's G1, so nothing relies on them and no tap
 * instructions appear on the lens.
 *
 * Privacy: while running, the phone position — rounded to about a
 * kilometre — is sent to api.adsb.lol every ~15 s to fetch nearby
 * aircraft. Nothing is stored: no history, no saved list, and Stop
 * clears the current list. Prediction is straight-line CPA; aircraft
 * turn, so "overhead in N min" is a hint, not a promise.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AircraftView, AppState, AppStatus, Channels} from "../shared/channels"
import {
  formatAltFt,
  formatEta,
  formatPasses,
  formatSpeedMph,
  lensLines,
  nearestLine,
  parseFeed,
  rankAircraft,
  type RankedAircraft,
} from "../shared/flight"

const POLL_MS = 15000
const MAX_BACKOFF_MS = 120000
const FETCH_TIMEOUT_MS = 12000
const GPS_TIMEOUT_MS = 8000
const GPS_STALE_MS = 60000
/** ~52 nm ≈ 60 miles. */
const RADIUS_NM = 52
const PAGE_RETURN_MS = 15000
const WATCH_DEBOUNCE_MS = 250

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

/**
 * fetch with a hard timeout (AbortController may not exist in
 * JSContext). The URL is hand-built: URLSearchParams may not exist in
 * Mentra's JSContext either. An identifying User-Agent is sent where
 * the runtime allows it, as adsb.lol asks feed users to identify.
 */
async function fetchJson(url: string): Promise<unknown> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("request timed out")), FETCH_TIMEOUT_MS),
  )
  const res = await Promise.race([
    fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "OverheadLens-MentraMiniapp/1.0.0 (personal use; adsb.lol data)",
      },
    }),
    timeout,
  ])
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

function toView(ranked: RankedAircraft): AircraftView {
  const ac = ranked.aircraft
  return {
    hex: ac.hex,
    title: ranked.title,
    flight: ac.flight,
    registration: ac.registration,
    etaLabel: formatEta(ranked.prediction.etaMin),
    etaMin: ranked.prediction.etaMin,
    passesLabel: formatPasses(ranked.prediction),
    altLabel: formatAltFt(ac.altFt),
    speedLabel: formatSpeedMph(ac.speedMph),
    distanceMi: ranked.prediction.distanceMi,
  }
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>

  let status: AppStatus = "stopped"
  let overhead: RankedAircraft[] = []
  let nearest: RankedAircraft | null = null
  let pageIndex = 0
  let topHex = ""
  let aircraftCount = 0
  let requestCount = 0
  let lastFetchAt: number | null = null
  let error = ""
  let notice = ""

  let gps: {lat: number; lng: number; accuracy: number | null; at: number} | null =
    null
  let unsubscribeLocation: (() => void) | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let pollIntervalMs = POLL_MS
  let fetching = false
  /** Incremented on Start/Stop so stale in-flight fetches are dropped. */
  let runToken = 0
  let pageReturnTimer: ReturnType<typeof setTimeout> | null = null

  // Diagnostics
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastWatchCommand: string | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let lastLensText = ""

  function snapshot(): AppState {
    return {
      status,
      overhead: overhead.map(toView),
      nearest: nearest ? toView(nearest) : null,
      pageIndex,
      aircraftCount,
      requestCount,
      lastFetchAt,
      gpsAccuracyM: gps?.accuracy ?? null,
      gpsAt: gps?.at ?? null,
      error,
      notice,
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

  // ---- lens ----------------------------------------------------------------

  function lensText(): string {
    if (status === "stopped") {
      return "Overhead Lens\nStopped\nStart on phone or watch"
    }
    if (status === "starting" && overhead.length === 0 && !nearest) {
      return error
        ? `Overhead Lens\n${error}`
        : "Overhead Lens\nFinding aircraft…"
    }
    const current = overhead[pageIndex]
    if (current) {
      return lensLines(current, pageIndex, overhead.length).join("\n")
    }
    const lines = ["Overhead Lens", "No aircraft overhead soon"]
    if (nearest) lines.push(nearestLine(nearest))
    if (error) lines.push(error)
    else if (aircraftCount > 0) lines.push(`${aircraftCount} aircraft nearby`)
    return lines.slice(0, 5).join("\n")
  }

  function renderLens(): void {
    const text = lensText()
    if (text === lastLensText) return
    lastLensText = text
    const d = session.capabilities?.display
    void session.display.render([
      {
        type: "text",
        id: "body",
        box: {x: 0, y: 0, w: d?.width ?? 576, h: d?.height ?? 288},
        text,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function refresh(): void {
    pushState()
    renderLens()
  }

  // ---- paging ----------------------------------------------------------------

  function clearPageReturn(): void {
    if (pageReturnTimer) clearTimeout(pageReturnTimer)
    pageReturnTimer = null
  }

  function armPageReturn(): void {
    clearPageReturn()
    if (pageIndex === 0) return
    pageReturnTimer = setTimeout(() => {
      pageReturnTimer = null
      pageIndex = 0
      watchNote = "back to soonest"
      refresh()
    }, PAGE_RETURN_MS)
  }

  function applyPageCommand(command: "next" | "prev" | "top"): void {
    if (status === "stopped" || overhead.length === 0) {
      watchNote = status === "stopped" ? "stopped" : "nothing overhead"
      refresh()
      return
    }
    if (command === "top") {
      pageIndex = 0
    } else {
      pageIndex = Math.max(
        0,
        Math.min(overhead.length - 1, pageIndex + (command === "next" ? 1 : -1)),
      )
    }
    watchNote = `page ${pageIndex + 1}/${overhead.length}`
    armPageReturn()
    refresh()
  }

  // ---- GPS + polling -----------------------------------------------------------

  function recordFix(lat: number, lng: number, accuracy?: number): void {
    gps = {lat, lng, accuracy: accuracy ?? null, at: Date.now()}
  }

  async function getFix(): Promise<boolean> {
    try {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("gps timed out")), GPS_TIMEOUT_MS),
      )
      const fix = await Promise.race([session.location.getOnce(), timeout])
      recordFix(fix.lat, fix.lng, fix.accuracy)
      return true
    } catch {
      return false
    }
  }

  function schedulePolling(): void {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = setInterval(() => void poll(), pollIntervalMs)
  }

  function isStopped(): boolean {
    return status === "stopped"
  }

  async function poll(): Promise<void> {
    if (status === "stopped" || fetching) return
    const token = runToken
    fetching = true
    try {
      if (!gps || Date.now() - gps.at > GPS_STALE_MS) {
        const ok = await getFix()
        if (token !== runToken || isStopped()) return
        if (!ok && !gps) {
          error = "No GPS fix — check location permission"
          status = "starting"
          refresh()
          return
        }
      }
      if (!gps) return
      // Round to ~1 km before the position leaves the phone.
      const lat = gps.lat.toFixed(2)
      const lon = gps.lng.toFixed(2)
      const url =
        "https://api.adsb.lol/v2/point/" + lat + "/" + lon + "/" + RADIUS_NM
      requestCount += 1
      const json = await fetchJson(url)
      if (token !== runToken || isStopped()) return
      const feed = parseFeed(json)
      const ranked = rankAircraft(gps.lat, gps.lng, feed)
      const newTopHex = ranked.overhead[0]?.aircraft.hex ?? ""
      overhead = ranked.overhead
      nearest = ranked.nearest
      aircraftCount = feed.length
      lastFetchAt = Date.now()
      error = ""
      notice = ""
      status = "running"
      if (pollIntervalMs !== POLL_MS) {
        pollIntervalMs = POLL_MS
        schedulePolling()
      }
      // A new sooner aircraft takes the lens straight back to page 1.
      if (pageIndex !== 0 && newTopHex && newTopHex !== topHex) {
        pageIndex = 0
        clearPageReturn()
        watchNote = "new sooner aircraft"
      }
      topHex = newTopHex
      pageIndex = Math.max(0, Math.min(pageIndex, overhead.length - 1))
      if (overhead.length === 0) pageIndex = 0
    } catch (e) {
      if (token !== runToken || isStopped()) return
      const message = e instanceof Error ? e.message : "network error"
      if (message.includes("429")) {
        // Rate limited: back off, keep running, say so.
        pollIntervalMs = Math.min(MAX_BACKOFF_MS, pollIntervalMs * 2)
        schedulePolling()
        error = `adsb.lol rate limit — retrying every ${Math.round(pollIntervalMs / 1000)}s`
      } else {
        error = `Fetch failed (${message}) — retrying`
      }
      if (status === "starting") status = "running"
    } finally {
      fetching = false
    }
    refresh()
  }

  function start(): void {
    if (status !== "stopped") return
    runToken += 1
    status = "starting"
    error = ""
    notice = ""
    pageIndex = 0
    topHex = ""
    pollIntervalMs = POLL_MS
    unsubscribeLocation?.()
    unsubscribeLocation = session.location.onUpdate((data) => {
      recordFix(data.lat, data.lng, data.accuracy)
    })
    schedulePolling()
    refresh()
    void poll()
  }

  function stop(): void {
    if (status === "stopped") return
    runToken += 1
    status = "stopped"
    unsubscribeLocation?.()
    unsubscribeLocation = null
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
    clearPageReturn()
    // Nothing saved, nothing hanging around.
    overhead = []
    nearest = null
    pageIndex = 0
    topHex = ""
    aircraftCount = 0
    gps = null
    error = ""
    notice = ""
    refresh()
  }

  function refreshNow(): void {
    if (status === "stopped") {
      watchNote = "stopped — start first"
      refresh()
      return
    }
    watchNote = "refreshing"
    void poll()
    refresh()
  }

  // ---- watch bridge (bezel + button, via phone notifications) -----------------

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
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = now
    if (command === "toggle") {
      if (status === "stopped") {
        watchNote = "started from watch"
        start()
      } else {
        watchNote = "stopped from watch"
        stop()
      }
    } else if (command === "ai") {
      refreshNow()
    } else {
      applyPageCommand(command)
    }
    refresh()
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

  ui.onOpen(() => pushState())
  ui.on("request-state", () => pushState())
  ui.on("start", () => start())
  ui.on("stop", () => stop())
  ui.on("refresh", () => refreshNow())

  refresh()
})
