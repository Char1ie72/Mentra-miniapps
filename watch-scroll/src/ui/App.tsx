import {useEffect, useRef, useState, type JSX} from "react"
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
  const [retentionInput, setRetentionInput] = useState(10)
  const prevCustomText = useRef("")

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      setRetentionInput(next.historyRetentionMin)
      if (prevCustomText.current && !next.customText) {
        // Pasted text auto-deleted (or cleared): drop the UI copy too,
        // so it does not linger in the textarea past its retention.
        setDraft("")
        setDraftTouched(false)
      } else if (!draftTouched) {
        setDraft(next.customText)
      }
      prevCustomText.current = next.customText
    })
    mentra.send("request-state", {})
    return unsub
  }, [draftTouched])

  // An unsent draft is memory-only too: auto-delete it after the
  // retention window with no edits (submitted text is expired by the
  // background on the same clock, which also clears this box).
  const retentionMin = state?.historyRetentionMin ?? 10
  useEffect(() => {
    if (!draft) return
    const ms = retentionMin === 0 ? 90_000 : retentionMin * 60_000
    const timer = setTimeout(() => {
      setDraft("")
      setDraftTouched(false)
    }, ms)
    return () => clearTimeout(timer)
  }, [draft, retentionMin])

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
        {state.usingCustomText && state.customTextExpiresAt
          ? ` · auto-deletes ${fmtTime(state.customTextExpiresAt)}`
          : ""}
      </p>
      {state.notice && <p className="muted small">{state.notice}</p>}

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
        long press G1_AI (next page). v1.0.2 · pasted text auto-deletes.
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
        <p className="muted small">
          This log is kept in memory only and auto-deletes on the same
          clock as your pasted text below.
        </p>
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
          an article, notes, a speech. Kept in memory only, never saved,
          and auto-deleted{" "}
          {state.historyRetentionMin === 0
            ? "shortly after you start reading — Don't keep is on"
            : `after ${state.historyRetentionMin} minutes`}
          . Paste it again to keep reading.
        </p>
        <label className="small">
          Keep pasted text for{" "}
          <select
            value={retentionInput}
            onChange={(e) => {
              const next = Number(e.target.value)
              setRetentionInput(next)
              mentra.send("save-settings", {historyRetentionMin: next})
            }}
          >
            <option value={10}>10 minutes, then auto-delete (default)</option>
            <option value={2}>2 minutes, then auto-delete</option>
            <option value={0}>Don&apos;t keep — clear shortly after shown</option>
          </select>
        </label>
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
