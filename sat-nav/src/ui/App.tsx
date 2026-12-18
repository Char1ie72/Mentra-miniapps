import {useEffect, useState, type JSX} from "react"
import type {AppState, Place} from "../shared/channels"
import {
  compassPoint,
  formatClock,
  formatDistance,
  formatDuration,
  formatMiles,
} from "../shared/nav"

function PlaceRow({
  place,
  isFavourite,
  disabled,
  onSelect,
  onToggleFavourite,
}: {
  place: Place
  isFavourite: boolean
  disabled: boolean
  onSelect: (p: Place) => void
  onToggleFavourite: (p: Place) => void
}): JSX.Element {
  return (
    <div className="card">
      <p className="card-title">{place.name}</p>
      {place.detail && <p className="muted small">{place.detail}</p>}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={disabled}
          onClick={() => onSelect(place)}
        >
          Go here
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label={isFavourite ? "Remove favourite" : "Save as favourite"}
          onClick={() => onToggleFavourite(place)}
        >
          {isFavourite ? "★ Favourite" : "☆ Save"}
        </button>
      </div>
    </div>
  )
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [query, setQuery] = useState("")

  useEffect(() => {
    const unsub = mentra.on("state", (next) => setState(next))
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Sat Nav</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const navigating = state.status === "navigating" || state.status === "rerouting"
  const busy = state.status === "searching" || state.status === "routing"
  const favouriteIds = new Set(state.favourites.map((f) => f.id))
  const dest = state.destination

  const statusText = (() => {
    switch (state.status) {
      case "searching":
        return "Searching…"
      case "routing":
        return "Finding route…"
      case "ready":
        return "Route ready — start when you set off"
      case "navigating":
        return state.gpsLost ? "Navigating — GPS signal lost" : "● Navigating"
      case "rerouting":
        return "⟳ Re-routing…"
      case "arrived":
        return "⚑ Arrived"
      default:
        return dest ? "Paused" : "Set a destination"
    }
  })()

  const doSearch = () => {
    if (query.trim() && !navigating && !busy) {
      mentra.send("search", {query: query.trim()})
    }
  }
  const select = (place: Place) => mentra.send("select-place", {place})
  const toggleFav = (place: Place) =>
    mentra.send("toggle-favourite", {place})

  const gpsText = state.gps
    ? `GPS ${state.gps.accuracy !== null ? `±${Math.round(state.gps.accuracy)} m` : "fix"} · ${new Date(state.gps.at).toLocaleTimeString("en-GB")}`
    : "No GPS fix yet"
  const speedText =
    state.speedMph === null
      ? "— mph"
      : `${state.speedMph > 2 ? Math.round(state.speedMph) : 0} mph`

  return (
    <div className="app">
      <h1>Sat Nav</h1>
      <p className="muted small">v1.0.3 · driving directions on the lens · watch bezel + button</p>
      <p className="notice">
        ⚠ Set your destination before driving. Never type, tap or read this
        screen while moving — the lens shows one instruction at a time, and
        road signs always win.
      </p>
      <p className="status">{statusText}</p>

      {state.error && <p className="error">{state.error}</p>}
      {state.notice && !state.error && <p className="muted">{state.notice}</p>}

      {dest && (
        <section>
          <h2>Destination</h2>
          <div className="card current">
            <p className="card-title">{dest.name}</p>
            {dest.detail && <p className="muted small">{dest.detail}</p>}
            {state.routeDistanceM !== null && state.routeDurationS !== null && (
              <p>
                {formatMiles(state.routeDistanceM)} ·{" "}
                {formatDuration(state.routeDurationS)}
                {state.etaAt ? ` · ETA ${formatClock(state.etaAt)}` : ""}
                {navigating && state.remainingM !== null
                  ? ` · ${formatMiles(state.remainingM)} left`
                  : ""}
              </p>
            )}
            <div className="row">
              <button
                type="button"
                disabled={navigating}
                onClick={() => toggleFav(dest)}
              >
                {favouriteIds.has(dest.id) ? "★ Favourite" : "☆ Save"}
              </button>
              {!navigating && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => mentra.send("clear-destination", {})}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="row">
            {!navigating ? (
              <button
                type="button"
                className="primary big"
                disabled={busy}
                onClick={() => mentra.send("start-navigation", {})}
              >
                ▶ Start navigation
              </button>
            ) : (
              <button
                type="button"
                className="danger big"
                onClick={() => mentra.send("stop-navigation", {})}
              >
                ■ Stop navigation
              </button>
            )}
          </div>
          {navigating && (
            <p className="muted small">
              Turn your Galaxy Watch bezel to preview the next or previous
              turn on the lens; it returns to the current turn by itself
              after 10 seconds. Watch button: tap = start/stop (only with
              a route already planned here), long press = repeat the
              current instruction. Stop navigation (when safely parked)
              to change destination.
            </p>
          )}
        </section>
      )}

      <p className="muted small">
        {gpsText} · Speed {speedText}
        {state.headingDeg !== null
          ? ` · Heading ${compassPoint(state.headingDeg)} (${Math.round(state.headingDeg)}°)`
          : ""}
        {state.rerouteCount > 0 ? ` · Re-routed ${state.rerouteCount}×` : ""}
      </p>

      {!navigating && (
        <section>
          <h2>Where to?</h2>
          <label>
            Place, street or postcode
            <input
              type="text"
              value={query}
              placeholder="e.g. Ferry Meadows, Peterborough"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") doSearch()
              }}
            />
          </label>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={busy || !query.trim()}
              onClick={doSearch}
            >
              {state.status === "searching" ? "Searching…" : "Search"}
            </button>
            {state.status === "searching" && (
              <button
                type="button"
                onClick={() => mentra.send("cancel-search", {})}
              >
                Cancel
              </button>
            )}
          </div>
          {state.searchResults.length > 0 && (
            <>
              <p className="muted small">
                Results for “{state.searchQuery}” — tap Go here:
              </p>
              {state.searchResults.map((p) => (
                <PlaceRow
                  key={p.id}
                  place={p}
                  isFavourite={favouriteIds.has(p.id)}
                  disabled={busy}
                  onSelect={select}
                  onToggleFavourite={toggleFav}
                />
              ))}
            </>
          )}

          {state.favourites.length > 0 && (
            <>
              <h2>Favourites</h2>
              {state.favourites.map((p) => (
                <PlaceRow
                  key={p.id}
                  place={p}
                  isFavourite
                  disabled={busy}
                  onSelect={select}
                  onToggleFavourite={toggleFav}
                />
              ))}
            </>
          )}

          {state.recents.length > 0 && (
            <>
              <h2>Recent places</h2>
              <p className="muted small">
                Kept in memory only — each recent auto-deletes 10
                minutes after you chose it. Favourites above are kept
                until you remove them.
              </p>
              {state.recents.map((p) => (
                <PlaceRow
                  key={p.id}
                  place={p}
                  isFavourite={favouriteIds.has(p.id)}
                  disabled={busy}
                  onSelect={select}
                  onToggleFavourite={toggleFav}
                />
              ))}
              <div className="row">
                <button
                  type="button"
                  className="danger"
                  onClick={() => mentra.send("clear-recents", {})}
                >
                  Clear recent places
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {state.steps.length > 0 && (
        <section>
          <h2>Route</h2>
          {state.steps.map((step, i) => {
            const isCurrent = navigating && i === state.targetIndex
            const isPreview = state.previewIndex === i
            return (
              <div
                key={i}
                className={`card${isCurrent || isPreview ? " current" : ""}`}
              >
                <p>
                  {step.arrow} {step.instruction}
                  {isCurrent ? " · on lens" : ""}
                  {isPreview ? " · preview" : ""}
                </p>
                <p className="muted small">
                  {step.type === "arrive"
                    ? "Destination"
                    : `then ${formatDistance(step.distanceM, false)} · ${formatDuration(step.durationS)}`}
                </p>
              </div>
            )
          })}
        </section>
      )}

      <section>
        <h2>Diagnostics</h2>
        <p className="muted small">
          Last watch command:{" "}
          {state.lastWatchCommand
            ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
            : "none yet — turn the watch bezel, or tap / long-press the watch button"}
          {state.hasNotificationPermission
            ? ""
            : " · notifications not allowed yet — allow them for Sat Nav in Mentra/Android settings, or watch commands can't reach it"}
        </p>
        <p className="muted small">
          Last glasses input:{" "}
          {state.lastInput
            ? `${state.lastInput} at ${new Date(state.lastInputAt ?? 0).toLocaleTimeString("en-GB")}`
            : "none yet"}
          {state.hasLocationPermission
            ? ""
            : " · location not declared/allowed — GPS directions need it"}
        </p>
        {state.lastRouteError && (
          <p className="muted small">Last route error: {state.lastRouteError}</p>
        )}
        <p className="muted small">
          Controls are here on your phone; temple taps may not be delivered
          by Mentra on the G1, so they are not relied on. (Double tap
          remains Mentra's screen-off gesture.) No live traffic and no
          speed-limit display — times are estimates.
        </p>
        <p className="muted small">
          Privacy: your GPS coordinates are sent only to Photon and OpenStreetMap Photon/Nominatim (place search) and OSRM (routing/re-routing), only when
          you search, plan or navigate. Favourites are stored on this
          phone only and kept until you remove them. Recent places,
          search results and your current destination are memory-only:
          recents and results auto-delete after 10 minutes, and the
          destination is forgotten when the app closes. Nothing else
          is stored or sent.
        </p>
        <p className="muted small">
          © OpenStreetMap contributors · Routing by OSRM
        </p>
      </section>
    </div>
  )
}
