import {useEffect, useState, type JSX} from "react"
import type {AircraftView, AppState} from "../shared/channels"

function AircraftCard({
  item,
  current,
}: {
  item: AircraftView
  current: boolean
}): JSX.Element {
  const ids = [item.flight, item.registration].filter(Boolean).join(" · ")
  return (
    <div className={current ? "card current" : "card"}>
      <p className="card-title">{item.title}</p>
      <p>
        {item.etaLabel} · {item.passesLabel.toLowerCase()}
      </p>
      <p className="muted small">
        {item.altLabel} · {item.speedLabel}
        {ids ? ` · ${ids}` : ""} · {item.distanceMi.toFixed(1)} mi away now
      </p>
    </div>
  )
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => setState(next))
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Overhead Lens</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const running = state.status !== "stopped"
  const statusText =
    state.status === "stopped"
      ? "Stopped"
      : state.status === "starting"
        ? "Starting — finding aircraft…"
        : state.overhead.length > 0
          ? `● Running — ${state.overhead.length} overhead soon`
          : "● Running — nothing overhead soon"

  return (
    <div className="app">
      <h1>Overhead Lens</h1>
      <p className="muted small">
        v1.0.0 · aircraft that might pass overhead · no API key needed
      </p>
      <p className="status">{statusText}</p>

      {state.error && <p className="error">{state.error}</p>}
      {state.notice && !state.error && <p className="muted">{state.notice}</p>}

      <div className="row">
        {running ? (
          <button
            type="button"
            className="danger"
            onClick={() => mentra.send("stop", {})}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            onClick={() => mentra.send("start", {})}
          >
            Start
          </button>
        )}
        <button
          type="button"
          disabled={!running}
          onClick={() => mentra.send("refresh", {})}
        >
          Refresh now
        </button>
      </div>
      <p className="muted small">
        Watch: tap the G1 Bezel button to start/stop, long-press to refresh
        now, turn the bezel to page through the list.
      </p>

      {running && state.overhead.length > 0 && (
        <section>
          <h2>Overhead soon</h2>
          {state.overhead.map((item, i) => (
            <AircraftCard
              key={item.hex || `${item.flight}-${i}`}
              item={item}
              current={i === state.pageIndex}
            />
          ))}
        </section>
      )}

      {running && state.overhead.length === 0 && (
        <section>
          <h2>Overhead soon</h2>
          <p className="muted">No aircraft overhead soon.</p>
          {state.nearest && (
            <>
              <p className="muted small">Nearest nearby:</p>
              <AircraftCard item={state.nearest} current={false} />
            </>
          )}
        </section>
      )}

      <section>
        <h2>How it works</h2>
        <p className="muted small">
          While running, Overhead Lens checks the free adsb.lol feed every
          15 seconds for aircraft within about 60 miles, and predicts each
          one's closest approach from its current position, track and speed.
          "Overhead soon" means passing within 3 miles in the next
          10 minutes. Aircraft turn, climb and descend, so treat the times
          as a heads-up, not a promise.
        </p>
        <p className="muted small">
          Privacy: your position, rounded to about a kilometre, is sent to
          api.adsb.lol only while the app is running, to fetch nearby
          aircraft. GPS is off when stopped. Nothing is saved — no history,
          and Stop clears the list.
        </p>
      </section>

      <section>
        <h2>Diagnostics</h2>
        <p className="muted small">
          Location permission: {state.hasLocationPermission ? "yes" : "no"} ·
          Notification permission:{" "}
          {state.hasNotificationPermission ? "yes" : "no"}
          <br />
          GPS:{" "}
          {state.gpsAt
            ? `fix ${new Date(state.gpsAt).toLocaleTimeString("en-GB")}${
                state.gpsAccuracyM !== null
                  ? ` (±${Math.round(state.gpsAccuracyM)} m)`
                  : ""
              }`
            : "no fix yet"}
          <br />
          Requests: {state.requestCount}
          {state.lastFetchAt
            ? ` · last ${new Date(state.lastFetchAt).toLocaleTimeString("en-GB")}`
            : ""}{" "}
          · aircraft in feed: {state.aircraftCount}
          <br />
          Last watch command:{" "}
          {state.lastWatchCommand
            ? `${state.lastWatchCommand} (${state.watchNote})`
            : "none yet"}{" "}
          · count {state.watchCount}
          <br />
          Last glasses input: {state.lastInput ?? "none"}
        </p>
      </section>
    </div>
  )
}
