import {useEffect, useState, type JSX} from "react"
import type {AppState} from "../shared/channels"
import {PIECES, findPiece, pieceNotes, type Category} from "../shared/music"
import type {Sensitivity} from "../shared/pitch"

const CATEGORIES: {id: Category; label: string}[] = [
  {id: "relaxing", label: "Relaxing"},
  {id: "modern", label: "Modern"},
]

function noteName(note: number, centreLabel: string): string {
  return note === 9 ? `9 (${centreLabel}, centre)` : String(note)
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [freqDrafts, setFreqDrafts] = useState<Record<number, string>>({})
  const [centreDraft, setCentreDraft] = useState<string | null>(null)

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
  const notes = pieceNotes(piece)
  const playing = state.status === "listening" || state.status === "manual"
  const calibrating = state.status === "calibrating"
  const diag = state.diagnostics
  const centreLabel = state.settings.centreLabel

  const statusText = calibrating
    ? `● Calibrating — play note ${state.calibratingNote ?? ""}`
    : state.status === "listening"
      ? "● Listening — play the big note on the lens"
      : state.status === "manual"
        ? "Manual mode — bezel or Next steps the notes"
        : state.status === "complete"
          ? "♪ Finished — well played"
          : "Paused"

  const windowStart = Math.max(0, state.position - 6)
  const windowNotes = notes.slice(windowStart, state.position + 14)

  return (
    <div className="app">
      <h1>Handpan Lens</h1>
      <p className="muted small">
        v1.0.0 · numbered tablature 1–9 · 9 is the centre {centreLabel} · no
        API key, nothing recorded or sent anywhere
      </p>
      <p className="status">{statusText}</p>
      {state.error && <p className="error">{state.error}</p>}
      {state.message && !state.error && <p className="notice">{state.message}</p>}

      <section>
        <h2>
          {piece.title}{" "}
          <span className="muted small">
            {piece.difficulty} · {piece.feel}
          </span>
        </h2>
        <p className="muted small">{piece.blurb}</p>
        <p className="tabline" aria-label="Tablature">
          {windowStart > 0 && <span className="muted">… </span>}
          {windowNotes.map((note, i) => {
            const index = windowStart + i
            const cls =
              index === state.position && state.status !== "complete"
                ? "tabnote current"
                : index < state.position
                  ? "tabnote done"
                  : "tabnote"
            return (
              <span key={index} className={cls}>
                {note}
              </span>
            )
          })}
          {windowStart + windowNotes.length < notes.length && (
            <span className="muted"> …</span>
          )}
        </p>
        <p className="muted small">
          Note {Math.min(state.position + 1, notes.length)} of {notes.length}
          {state.expectedNote !== null &&
            ` · play ${noteName(state.expectedNote, centreLabel)}`}
          {state.mistakes > 0 && ` · ${state.mistakes} wrong`}
          {state.loops > 0 && ` · loop ${state.loops + 1}`}
        </p>

        <div className="row">
          {playing || calibrating ? (
            <button
              type="button"
              className="danger big"
              onClick={() => mentra.send("stop", {})}
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="primary big"
              onClick={() => mentra.send("start", {})}
            >
              Start
            </button>
          )}
          <button type="button" onClick={() => mentra.send("restart", {})}>
            Restart
          </button>
        </div>
        <div className="row">
          <button type="button" onClick={() => mentra.send("prev-note", {})}>
            ◀ Back a note
          </button>
          <button type="button" onClick={() => mentra.send("next-note", {})}>
            Next note ▶
          </button>
        </div>
        <p className="muted small">
          Watch: tap the G1 Bezel button to start/stop, long-press to restart
          the piece, turn the bezel for next/previous piece (in manual mode
          the bezel steps through notes instead).
        </p>
      </section>

      <section>
        <h2>Calibration — {state.calibratedCount}/9 notes</h2>
        <p className="muted small">
          So the app recognises your handpan, strike each note once when
          asked: 1–8 are the numbered fields, 9 is the centre {centreLabel}.
          Pitches are saved on this phone only.
        </p>
        {calibrating ? (
          <>
            <p className="status">
              Play note {state.calibratingNote}
              {state.calibratingNote === 9 ? ` (${centreLabel}, centre)` : ""} —
              strike once and let it ring
            </p>
            <div className="row">
              <button
                type="button"
                onClick={() => mentra.send("skip-calibration-note", {})}
              >
                Skip this note
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => mentra.send("cancel-calibration", {})}
              >
                Cancel calibration
              </button>
            </div>
          </>
        ) : (
          <div className="row">
            <button
              type="button"
              className={state.calibratedCount < 9 ? "primary" : ""}
              onClick={() => mentra.send("start-calibration", {})}
            >
              {state.calibratedCount === 0
                ? "Calibrate my handpan"
                : state.calibratedCount < 9
                  ? "Finish calibration"
                  : "Recalibrate all notes"}
            </button>
            {state.calibratedCount > 0 && (
              <button
                type="button"
                className="danger"
                onClick={() => mentra.send("clear-calibration", {})}
              >
                Clear calibration
              </button>
            )}
          </div>
        )}
        <div className="notegrid">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((note) => {
            const hz = state.profile[note]
            const draft = freqDrafts[note]
            return (
              <div
                key={note}
                className={
                  state.calibratingNote === note ? "notecell current" : "notecell"
                }
              >
                <p className="card-title">
                  {noteName(note, centreLabel)}
                </p>
                <p className="muted small">
                  {hz ? `${hz.toFixed(1)} Hz` : "not calibrated"}
                </p>
                <button
                  type="button"
                  disabled={calibrating}
                  onClick={() =>
                    mentra.send("start-calibration", {note})
                  }
                >
                  Strike to set
                </button>
                <input
                  inputMode="decimal"
                  placeholder="Hz"
                  value={draft ?? ""}
                  onChange={(e) =>
                    setFreqDrafts({...freqDrafts, [note]: e.target.value})
                  }
                />
                <button
                  type="button"
                  disabled={!draft}
                  onClick={() => {
                    const value = Number(draft)
                    mentra.send("set-note-frequency", {
                      note,
                      hz: Number.isFinite(value) && value > 0 ? value : null,
                    })
                    setFreqDrafts({...freqDrafts, [note]: ""})
                  }}
                >
                  Save Hz
                </button>
              </div>
            )
          })}
        </div>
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
                <p className="small tabtext">
                  {p.phrases.join("  /  ")}
                </p>
                <button
                  type="button"
                  disabled={p.id === state.pieceId}
                  onClick={() =>
                    mentra.send("select-piece", {pieceId: p.id})
                  }
                >
                  {p.id === state.pieceId ? "Selected" : "Play this"}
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
            checked={state.settings.manualMode}
            onChange={(e) =>
              mentra.send("update-settings", {manualMode: e.target.checked})
            }
          />{" "}
          Manual mode (no listening — bezel/phone advance). Use this if the
          glasses audio arrives compressed.
        </label>
        <label>
          <input
            type="checkbox"
            className="inline"
            checked={state.settings.loop}
            onChange={(e) =>
              mentra.send("update-settings", {loop: e.target.checked})
            }
          />{" "}
          Loop the piece when it finishes
        </label>
        <label>
          Listening sensitivity
          <select
            value={state.settings.sensitivity}
            onChange={(e) =>
              mentra.send("update-settings", {
                sensitivity: e.target.value as Sensitivity,
              })
            }
          >
            <option value="low">Low — firm strikes only</option>
            <option value="medium">Medium</option>
            <option value="high">High — soft strikes count</option>
          </select>
        </label>
        <label>
          Name for note 9 (centre)
          <input
            value={centreDraft ?? centreLabel}
            onChange={(e) => setCentreDraft(e.target.value)}
            onBlur={() => {
              if (centreDraft !== null) {
                mentra.send("update-settings", {centreLabel: centreDraft})
                setCentreDraft(null)
              }
            }}
          />
        </label>
      </section>

      <section>
        <h2>Diagnostics</h2>
        <p className="muted small">
          If a note is not advancing, screenshot this section.
        </p>
        <div className="card">
          <p>Audio format: {diag.audioFormat || "none received yet"}</p>
          {diag.compressedAudio && (
            <p className="error">
              Compressed audio — pitch detection needs PCM. Manual mode still
              works.
            </p>
          )}
          <p>
            Sample rate:{" "}
            {diag.sampleRate
              ? `${diag.sampleRate} Hz`
              : diag.sampleRateAssumed
                ? "not reported — assuming 16000 Hz"
                : "—"}
          </p>
          <p>
            Mic level: {(diag.level * 100).toFixed(1)}% · noise floor{" "}
            {(diag.noiseFloor * 100).toFixed(2)}%
          </p>
          <p>
            Chunks: {diag.chunkCount} · last {diag.lastChunkBytes} bytes ·
            strikes heard: {diag.onsetCount}
          </p>
          <p>
            Last pitch:{" "}
            {diag.lastPitchHz
              ? `${diag.lastPitchHz.toFixed(1)} Hz`
              : "—"}
            {diag.lastMatchedNote !== null &&
              ` → note ${diag.lastMatchedNote}`}
            {diag.lastConfidence !== null &&
              ` · confidence ${Math.round(diag.lastConfidence * 100)}%`}
          </p>
          <p>
            Expected note:{" "}
            {state.expectedNote !== null
              ? noteName(state.expectedNote, centreLabel)
              : "—"}
          </p>
          <p>
            Permissions: microphone{" "}
            {diag.hasMicPermission ? "declared" : "NOT declared"} · watch
            notifications{" "}
            {diag.hasNotificationPermission ? "declared" : "NOT declared"}
          </p>
          <p>
            Last glasses input: {diag.lastInput ?? "none"} · last watch
            command: {diag.lastWatchCommand ?? "none"} ({diag.watchCount}{" "}
            received)
          </p>
        </div>
        <p className="muted small">
          Privacy: listening only runs between Start and Stop. Audio is
          analysed on the phone to spot note pitches and is never recorded,
          saved or sent anywhere. Only calibration pitches and settings are
          kept, on this phone.
        </p>
      </section>
    </div>
  )
}
