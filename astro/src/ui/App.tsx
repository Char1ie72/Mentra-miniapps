import {useEffect, useState, type JSX} from "react"
import type {AppState} from "../shared/channels"

function fmt(at: number | null): string {
  if (!at) return "—"
  return new Date(at).toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"})
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [latInput, setLatInput] = useState("")
  const [lonInput, setLonInput] = useState("")

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      setLatInput((prev) => prev || next.manualLat)
      setLonInput((prev) => prev || next.manualLon)
    })
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Astro Assistant 2</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const sel = state.targets.find((t) => t.id === state.selectedId)
  const w = state.weather

  return (
    <div className="app">
      <h1>Astro Assistant 2</h1>
      <p className="muted small">v1.1.2 · watch bezel + button</p>
      <p className="status">
        {state.locationSource === "gps" && state.lat !== null
          ? `GPS ${state.lat.toFixed(2)}, ${state.lon?.toFixed(2)}`
          : state.locationSource === "manual"
            ? `Manual ${state.lat?.toFixed(2)}, ${state.lon?.toFixed(2)}`
            : "No location yet"}
        {state.updatedAt ? ` · updated ${fmt(state.updatedAt)}` : ""}
      </p>
      {state.error && <p className="error">{state.error}</p>}

      <div className="row">
        <button type="button" className="primary" onClick={() => mentra.send("refresh", {})}>
          ⟳ Refresh
        </button>
        <button type="button" onClick={() => mentra.send("prev-page", {})}>‹ Lens</button>
        <button type="button" onClick={() => mentra.send("next-page", {})}>
          Lens page {state.lensPage + 1}/{state.lensPageCount} ›
        </button>
        <button type="button" onClick={() => mentra.send("toggle-auto-advance", {})}>
          Auto-page {state.autoAdvance ? "on" : "off"}
        </button>
      </div>
      <p className="muted small">
        Turn your Galaxy Watch bezel to page the lens (auto-page pauses
        for 30 seconds after a bezel turn). Watch button: tap = refresh
        tonight + forecast, long press = best target card (again =
        next target). On the glasses (temple
        touchpad, if Mentra delivers it): single tap = next page, long
        press = refresh, triple tap = auto-page on/off. Pages also turn
        themselves every 8 seconds while auto-page is on (pausing for 30
        seconds after you page manually), so they cycle through everything.
        Double tap is Mentra's screen-off gesture, so it is intentionally
        unused.
      </p>
      <p className="muted small">
        Last glasses input: {state.lastInput
          ? `${state.lastInput} at ${fmt(state.lastInputAt)}`
          : "none yet — tap a temple and this line should update"}
      </p>
      <p className="muted small">
        Last watch command: {state.lastWatchCommand
          ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
          : "none yet — turn the watch bezel, or tap / long-press the watch button"}
        {state.hasNotificationPermission
          ? ""
          : " · notifications not allowed yet — allow them for Astro Assistant 2 in Mentra/Android settings, or watch commands can't reach it"}
      </p>

      <section>
        <h2>Tonight</h2>
        <p>
          {state.darkStart
            ? <>Astronomical darkness <strong>{fmt(state.darkStart)}–{fmt(state.darkEnd)}</strong></>
            : "No full astronomical darkness tonight (Sun never below −18°)."}
          {state.sunAltNow !== null && <> Sun now {Math.round(state.sunAltNow)}°.</>}
        </p>
        <p>
          {state.moonPhase}
          {state.moonIllumination !== null &&
            <> · {Math.round(state.moonIllumination * 100)}% lit</>}
          {state.moonAltNow !== null &&
            <> · altitude {Math.round(state.moonAltNow)}°</>}
        </p>
        {state.verdict && <p className="notice">{state.verdict}</p>}
      </section>

      <section>
        <h2>Cloud forecast (Open-Meteo)</h2>
        {w.status === "loading" && <p className="muted">Fetching forecast…</p>}
        {w.status === "error" && (
          <p className="error">Forecast unavailable: {w.error}. Astronomy below still works offline.</p>
        )}
        {w.status === "ok" && (
          <>
            <p>
              {w.currentCloud !== null && <>Now ~{Math.round(w.currentCloud)}% cloud. </>}
              {w.bestWindow}.{" "}
              {w.score !== null && <>Clear-sky score <strong>{w.score}/10</strong>. </>}
              {w.dewRisk}
            </p>
            <div className="hours">
              {w.hours.slice(0, 12).map((h) => (
                <div className="hour" key={h.at}>
                  <span className="hour-time">{fmt(h.at)}</span>
                  <span className="bar-wrap">
                    <span className="bar" style={{width: `${Math.min(100, h.cloud)}%`}} />
                  </span>
                  <span className="hour-cloud">{Math.round(h.cloud)}%</span>
                  <span className="muted small">
                    L{Math.round(h.cloudLow)} M{Math.round(h.cloudMid)} H{Math.round(h.cloudHigh)}
                    {" · "}{h.tempC.toFixed(0)}°C dew {h.dewPointC.toFixed(0)}°C
                    {" · "}{Math.round(h.windKmh)} km/h
                  </span>
                </div>
              ))}
            </div>
            <p className="muted small">
              Bars = total cloud cover. L/M/H = low/mid/high cloud. Forecast,
              not a guarantee — check the sky before a long session.
            </p>
          </>
        )}
      </section>

      <section>
        <h2>Targets tonight</h2>
        {state.targets.length === 0 && (
          <p className="muted">Nothing from the catalogue is well placed tonight.</p>
        )}
        {state.targets.map((t) => (
          <button
            key={t.id}
            type="button"
            className={t.id === state.selectedId ? "target selected" : "target"}
            onClick={() => mentra.send("select-target", {id: t.id})}
          >
            <strong>{t.name}</strong>
            <span className="muted small">
              {" "}· score {t.score} · max {Math.round(t.maxAlt)}° at {fmt(t.transitAt)}
              {" "}· good {fmt(t.visibleFrom)}–{fmt(t.visibleTo)}
              {" "}· now az {Math.round(t.azNow)}° {t.compass}, alt {Math.round(t.altNow)}°
            </span>
          </button>
        ))}
      </section>

      {sel && (
        <section>
          <h2>Guide: {sel.name}</h2>
          <p>
            Now azimuth {Math.round(sel.azNow)}° ({sel.compass}), altitude{" "}
            {Math.round(sel.altNow)}°. Transit {fmt(sel.transitAt)} at{" "}
            {Math.round(sel.maxAlt)}°. Good window {fmt(sel.visibleFrom)}–
            {fmt(sel.visibleTo)}.
          </p>
          <ul>
            {sel.hints.map((hint, i) => <li key={i}>{hint}</li>)}
          </ul>
          <p className="muted small">
            DWARF 3 hints are starting points, not gospel — adjust for your
            sky brightness and how the first subs look.
          </p>
        </section>
      )}

      <section>
        <h2>Phone compass (experimental)</h2>
        <p>
          {state.headingDeg !== null
            ? <>Phone heading {Math.round(state.headingDeg)}°. {state.headingNearest}</>
            : "No heading yet."}
        </p>
        <p className="muted small">
          The G1 has no compass Mentra can read, so this uses your phone's
          compass. It only means anything with the phone in your hand,
          pointing the same way you're looking.
        </p>
      </section>

      <section>
        <h2>Settings</h2>
        <label>
          Manual latitude
          <input type="text" inputMode="decimal" placeholder="e.g. 52.59"
            value={latInput} onChange={(e) => setLatInput(e.target.value)} />
        </label>
        <label>
          Manual longitude
          <input type="text" inputMode="decimal" placeholder="e.g. -0.21"
            value={lonInput} onChange={(e) => setLonInput(e.target.value)} />
        </label>
        <div className="row">
          <button type="button" className="primary"
            onClick={() => mentra.send("save-manual-location", {lat: latInput, lon: lonInput})}>
            Use manual location
          </button>
          <button type="button" onClick={() => mentra.send("use-gps", {})}>
            Use phone GPS
          </button>
        </div>
        <p className="muted small">
          No API keys needed. Location (rounded to ~1 km) is sent only to
          Open-Meteo for the cloud forecast. Positions are approximate,
          planning-grade maths. No cards, history or recents are saved:
          tonight and targets are worked out live, the cached forecast
          auto-deletes after 10 minutes and is fetched fresh, and only
          your settings here (manual location, auto-page) are kept.
        </p>
      </section>
    </div>
  )
}
