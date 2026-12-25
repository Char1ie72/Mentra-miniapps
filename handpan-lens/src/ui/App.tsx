import {useEffect, useState, type JSX} from "react"
import type {AppState} from "../shared/channels"
import {
  PIECES,
  findPiece,
  formatPhraseLine,
  pieceNotes,
  type Category,
} from "../shared/music"

const CATEGORIES: {id: Category; label: string}[] = [
  {id: "relaxing", label: "Relaxing"},
  {id: "modern", label: "Modern"},
]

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
        <h1>Handpan Lens</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const piece = findPiece(state.pieceId)
  const pieceNumber = PIECES.findIndex((p) => p.id === piece.id) + 1
  const diag = state.diagnostics

  return (
    <div className="app">
      <h1>Handpan Lens</h1>
      <p className="muted small">
        v1.1.0 · numbered tablature 1–9 · 9 is the centre ding · whole piece
        on the lens, no listening, no API key
      </p>
      {state.message && <p className="notice">{state.message}</p>}

      <section>
        <h2>
          {piece.title}{" "}
          <span className="muted small">
            {piece.difficulty} · {piece.feel} · piece {pieceNumber}/
            {PIECES.length}
          </span>
        </h2>
        <p className="muted small">{piece.blurb}</p>
        <div className="tabblock" aria-label="Full tablature">
          {piece.phrases.map((phrase, i) => (
            <p key={i} className="tabphrase">
              {formatPhraseLine(phrase)}
            </p>
          ))}
        </div>
        <p className="muted small">
          {pieceNotes(piece).length} notes · lens page {state.page + 1} of{" "}
          {state.pageCount}
          {state.pageCount === 1 && " — whole piece on one screen"}
        </p>

        <div className="row">
          <button
            type="button"
            disabled={state.page === 0}
            onClick={() => mentra.send("prev-page", {})}
          >
            ◀ Prev page
          </button>
          <button
            type="button"
            disabled={state.page + 1 >= state.pageCount}
            onClick={() => mentra.send("next-page", {})}
          >
            Next page ▶
          </button>
          <button type="button" onClick={() => mentra.send("restart", {})}>
            Back to start
          </button>
        </div>
        <div className="row">
          <button type="button" onClick={() => mentra.send("prev-piece", {})}>
            ◀ Prev piece
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => mentra.send("next-piece", {})}
          >
            Next piece ▶
          </button>
        </div>
        <p className="muted small">
          Watch: turn the bezel for next/previous page, tap the G1 Bezel
          button for the next piece, long-press to go back to page 1.
        </p>
      </section>

      <section>
        <h2>Library</h2>
        {CATEGORIES.map((category) => (
          <div key={category.id}>
            <h3>{category.label}</h3>
            {PIECES.filter((p) => p.category === category.id).map((p) => (
              <div
                key={p.id}
                className={p.id === state.pieceId ? "card current" : "card"}
              >
                <p className="card-title">
                  {p.title}{" "}
                  <span className="muted small">
                    {p.difficulty} · {pieceNotes(p).length} notes · {p.feel}
                  </span>
                </p>
                <p className="muted small">{p.blurb}</p>
                <div className="tabblock small">
                  {p.phrases.map((phrase, i) => (
                    <p key={i} className="tabphrase">
                      {formatPhraseLine(phrase)}
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={p.id === state.pieceId}
                  onClick={() =>
                    mentra.send("select-piece", {pieceId: p.id})
                  }
                >
                  {p.id === state.pieceId ? "On the lens" : "Show on lens"}
                </button>
              </div>
            ))}
          </div>
        ))}
      </section>

      <section>
        <h2>Settings</h2>
        <label>
          <input
            type="checkbox"
            className="inline"
            checked={state.settings.autoPage}
            onChange={(e) =>
              mentra.send("update-settings", {autoPage: e.target.checked})
            }
          />{" "}
          Auto-page longer pieces on a timer (off = bezel only)
        </label>
        <label>
          Seconds per page
          <select
            value={state.settings.autoPageSec}
            onChange={(e) =>
              mentra.send("update-settings", {
                autoPageSec: Number(e.target.value),
              })
            }
          >
            <option value={8}>8 seconds</option>
            <option value={12}>12 seconds</option>
            <option value={20}>20 seconds</option>
            <option value={30}>30 seconds</option>
          </select>
        </label>
      </section>

      <section>
        <h2>Diagnostics</h2>
        <div className="card">
          <p>
            Watch notifications:{" "}
            {diag.hasNotificationPermission ? "declared" : "NOT declared"} ·
            last watch command: {diag.lastWatchCommand ?? "none"} (
            {diag.watchCount} received)
          </p>
          <p>Last glasses input: {diag.lastInput ?? "none"}</p>
        </div>
        <p className="muted small">
          Privacy: no microphone, nothing recorded, no network, no API key.
          Only the selected piece and settings are kept, on this phone.
        </p>
      </section>
    </div>
  )
}
