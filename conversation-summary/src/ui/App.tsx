import {useEffect, useState, type JSX} from "react"
import type {AppState} from "../shared/channels"

const STATUS_LABEL: Record<AppState["status"], string> = {
  idle: "Ready",
  listening: "Listening…",
  paused: "Paused (kept)",
  summarising: "Summarising…",
  done: "Summary ready",
  error: "Needs attention",
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [modelInput, setModelInput] = useState("")
  const [settingsSaved, setSettingsSaved] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      setModelInput((prev) => prev || next.model)
    })
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Conversation Summary</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const listening = state.status === "listening"
  const paused = state.status === "paused"
  const busy = state.status === "summarising"
  const hasTranscript = state.lines.length > 0

  const saveSettings = () => {
    mentra.send("save-settings", {apiKey: apiKeyInput, model: modelInput})
    setApiKeyInput("")
    setSettingsSaved(true)
    setTimeout(() => setSettingsSaved(false), 2500)
  }

  return (
    <div className="app">
      <h1>Conversation Summary</h1>
      <p className="muted small">v0.2.1 · watch bezel + button</p>
      <p className="status">
        {STATUS_LABEL[state.status]}
        {(listening || paused) && state.startedAt
          ? ` · started ${new Date(state.startedAt).toLocaleTimeString("en-GB")}`
          : ""}
        {hasTranscript ? ` · ${state.lines.length} lines` : ""}
      </p>

      {!state.hasKey && (
        <p className="notice">
          Add your free Gemini API key in Settings below before your first
          summary. The key is stored only on this phone.
        </p>
      )}
      {state.error && <p className="error">{state.error}</p>}

      <div className="row">
        {!listening ? (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => mentra.send("start-listening", {})}
          >
            {paused ? "▶ Resume listening" : "▶ Start listening"}
          </button>
        ) : null}
        {(listening || paused) && (
          <button
            type="button"
            className={listening ? "primary" : undefined}
            onClick={() => mentra.send("stop-and-summarise", {})}
          >
            ■ End &amp; summarise
          </button>
        )}
        {hasTranscript && !listening && !paused && (
          <button
            type="button"
            disabled={busy}
            onClick={() => mentra.send("summarise-again", {})}
          >
            Summarise again
          </button>
        )}
      </div>
      <p className="muted small">
        Controls are on your phone and your watch: tap the watch button
        to start/pause/resume (pausing keeps the transcript — it never
        ends the conversation), long-press it to summarise so far
        without ending, or use Start / End &amp; summarise here. While a
        summary is on the lens, turning your Galaxy Watch bezel turns
        its pages. The lens shows status and summaries only, never the
        transcript.
      </p>
      <p className="muted small">
        Last glasses input: {state.lastInput
          ? `${state.lastInput} at ${new Date(state.lastInputAt ?? 0).toLocaleTimeString("en-GB")}`
          : "none yet — tap a temple and this line should update"}
      </p>
      <p className="muted small">
        Last bezel command: {state.lastBezelCommand
          ? `${state.lastBezelCommand} at ${new Date(state.lastBezelAt ?? 0).toLocaleTimeString("en-GB")} · ${state.bezelCount} received · ${state.bezelNote}`
          : "none yet — turn the watch bezel while the summary is on the lens"}
        {state.hasNotificationPermission
          ? ""
          : " · notifications not allowed yet — allow them for Conversation Summary in Mentra/Android settings, or the bezel can't reach it"}
      </p>
      <p className="muted small">
        Last watch command: {state.lastWatchCommand
          ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
          : "none yet — tap the watch button (start/pause) or long-press it (summarise so far) while this app is open"}
      </p>

      {state.interimSummary && (
        <section>
          <h2>Interim summary (conversation kept)</h2>
          <pre className="summary">{state.interimSummary}</pre>
        </section>
      )}

      {state.summary && (
        <section>
          <h2>Summary</h2>
          <pre className="summary">{state.summary}</pre>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                mentra.send("copy-summary", {})
                setCopied(true)
                setTimeout(() => setCopied(false), 2500)
              }}
            >
              {copied ? "Copied ✓" : "Copy"}
            </button>
            <button type="button" onClick={() => mentra.send("share-summary", {})}>
              Share…
            </button>
            {state.pageCount > 1 && (
              <>
                <button
                  type="button"
                  disabled={state.page === 0}
                  onClick={() => mentra.send("prev-page", {})}
                >
                  ‹ Lens page
                </button>
                <button
                  type="button"
                  disabled={state.page >= state.pageCount - 1}
                  onClick={() => mentra.send("next-page", {})}
                >
                  Lens page ›
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {(hasTranscript || state.interim) && (
        <section>
          <h2>Transcript</h2>
          <div className="transcript">
            {state.lines.map((line, i) => (
              <p key={i}>
                <span className="time">
                  {new Date(line.at).toLocaleTimeString("en-GB")}
                </span>{" "}
                {line.text}
              </p>
            ))}
            {state.interim && <p className="interim">{state.interim}…</p>}
          </div>
        </section>
      )}

      <section>
        <h2>Settings</h2>
        <label>
          Gemini API key {state.hasKey ? "(saved on this phone)" : ""}
          <input
            type="password"
            autoComplete="off"
            placeholder={
              state.hasKey
                ? "Leave blank to keep the saved key"
                : "Paste your free Gemini API key"
            }
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
          />
        </label>
        <label>
          Gemini model
          <input
            type="text"
            autoComplete="off"
            value={modelInput}
            onChange={(e) => setModelInput(e.target.value)}
          />
        </label>
        <div className="row">
          <button type="button" className="primary" onClick={saveSettings}>
            Save settings
          </button>
          {settingsSaved && <span className="muted">Saved ✓</span>}
        </div>
        <p className="muted small">
          Get a free key at aistudio.google.com/apikey. When you end a
          conversation, the transcript is sent to Google Gemini using your
          key; nothing is sent while you are still talking.
        </p>
      </section>

      {(hasTranscript || state.summary) && (
        <div className="row">
          <button type="button" className="danger" onClick={() => mentra.send("clear-all", {})}>
            Clear transcript &amp; summary
          </button>
        </div>
      )}
    </div>
  )
}
