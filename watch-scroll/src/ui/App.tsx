import {useEffect, useState, type JSX} from "react"
import type {AppState} from "../shared/channels"

function fmtTime(at: number): string {
  return new Date(at).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [draft, setDraft] = useState("")
  const [draftTouched, setDraftTouched] = useState(false)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      if (!draftTouched) setDraft(next.customText)
    })
    mentra.send("request-state", {})
    return unsub
  }, [draftTouched])

  if (!state) {
    return (
      <div className="app">
        <h1>Watch Scroll Test</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  return (
    <div className="app">
      <h1>Watch Scroll Test</h1>
      <p className="status">
        Page {state.page + 1} of {state.pageCount} ·{" "}
        {state.usingCustomText ? "your text" : "sample text"}
      </p>

      {!state.hasNotificationPermission && (
        <p className="error">
          Notification permission is not granted, so scroll commands cannot
          arrive. Allow notifications for this miniapp in Mentra, and check
          Mentra has notification access in Android Settings.
        </p>
      )}

      <div className="row">
        <button type="button" onClick={() => mentra.send("prev-page", {})}>
          ‹ Prev
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => mentra.send("next-page", {})}
        >
          Next ›
        </button>
        <button type="button" onClick={() => mentra.send("top-page", {})}>
          Top
        </button>
      </div>
      <p className="muted small">
        These buttons test the lens. The real test is your watch: bezel
        notifications titled G1_SCROLL_DOWN (next) and G1_SCROLL_UP
        (previous), watch button tap G1_TOGGLE (back to first page) and
        long press G1_AI (next page). v1.0.1.
      </p>

      <section>
        <h2>Diagnostic</h2>
        <p className="small">
          Notifications seen this session: {state.notificationCount} · scroll
          commands acted on: {state.commandCount}
          <br />
          Last glasses input:{" "}
          {state.lastInput
            ? `${state.lastInput} at ${state.lastInputAt ? fmtTime(state.lastInputAt) : ""}`
            : "none yet"}
          <br />
          Last watch command:{" "}
          {state.lastWatchCommand
            ? `${state.lastWatchCommand} at ${state.lastWatchAt ? fmtTime(state.lastWatchAt) : ""} · ${state.watchNote}`
            : "none yet — turn the watch bezel, or tap / long-press the watch button"}
        </p>
        {state.recentNotifications.length === 0 ? (
          <p className="muted small">
            No notifications received yet. Press a MacroDroid button on your
            watch — what Mentra delivers will be listed here.
          </p>
        ) : (
          state.recentNotifications.map((n, i) => (
            <div className="card" key={`${n.at}-${i}`}>
              <p>
                <span className="card-title">{n.title || "(no title)"}</span>{" "}
                <span className="time">{fmtTime(n.at)}</span>
              </p>
              <p className="small muted">
                {n.app}
                {n.packageName ? ` · ${n.packageName}` : ""} · action: {n.action}
              </p>
              {n.content && <p className="small">{n.content}</p>}
            </div>
          ))
        )}
        <div className="row">
          <button type="button" onClick={() => mentra.send("clear-log", {})}>
            Clear log
          </button>
        </div>
      </section>

      <section>
        <h2>Your own text</h2>
        <p className="muted small">
          Paste anything here and scroll it on the lens with your watch —
          an article, notes, a speech. Saved on the phone only.
        </p>
        <textarea
          value={draft}
          rows={8}
          placeholder="Paste text to read on the glasses…"
          onChange={(e) => {
            setDraft(e.target.value)
            setDraftTouched(true)
          }}
        />
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={draft.trim().length === 0}
            onClick={() => mentra.send("set-text", {text: draft})}
          >
            Read this text
          </button>
          <button
            type="button"
            onClick={() => {
              setDraft("")
              setDraftTouched(false)
              mentra.send("use-sample", {})
            }}
          >
            Use sample text
          </button>
        </div>
      </section>
    </div>
  )
}
