import {useEffect, useRef, useState, type JSX} from "react"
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
  const [retentionInput, setRetentionInput] = useState(10)
  const settingsLoaded = useRef(false)
  const [settingsSaved, setSettingsSaved] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      setModelInput((prev) => prev || next.model)
      if (!settingsLoaded.current) {
        settingsLoaded.current = true
        setRetentionInput(next.transcriptRetentionMin)
      }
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
    mentra.send("save-settings", {
      apiKey: apiKeyInput,
      model: modelInput,
      transcriptRetentionMin: retentionInput,
    })
    setApiKeyInput("")
    setSettingsSaved(true)
    setTimeout(() => setSettingsSaved(false), 2500)
  }

  return (
    <div className="app">
      <h1>Conversation Summary</h1>
      <p className="muted small">v0.3.1 · watch bezel + button</p>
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
          <p className="muted small">
            Memory-only — auto-deletes
            {state.interimSummaryDeleteAt
              ? ` at ${new Date(state.interimSummaryDeleteAt).toLocaleTimeString("en-GB")}`
              : " soon"}
            . Copy or share it before then if you want to keep it.
          </p>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                mentra.send("copy-interim-summary", {})
                setCopied(true)
                setTimeout(() => setCopied(false), 2500)
              }}
            >
              {copied ? "Copied ✓" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => mentra.send("share-interim-summary", {})}
            >
              Share…
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => mentra.send("clear-summary", {})}
            >
              Clear summary now
            </button>
          </div>
        </section>
      )}

      {state.summary && (
        <section>
          <h2>Summary</h2>
          <pre className="summary">{state.summary}</pre>
          <p className="muted small">
            Memory-only — auto-deletes
            {state.summaryDeleteAt
              ? ` at ${new Date(state.summaryDeleteAt).toLocaleTimeString("en-GB")}`
              : " soon"}
            . Copy or share it before then if you want to keep it.
          </p>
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
            <button
              type="button"
              className="danger"
              onClick={() => mentra.send("clear-summary", {})}
            >
              Clear summary now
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
        <h2>Heard words</h2>
        <p className="muted small">
          Heard words are kept only in memory while you talk — never
          saved on the phone — so the summary can cover the whole
          conversation, however long. When you end it they auto-delete{" "}
          {state.transcriptRetentionMin === 0
            ? "straight after the summary is made (or on ending without one)"
            : `${state.transcriptRetentionMin} minutes later`}
          {state.transcriptDeleteAt
            ? ` (at ${new Date(state.transcriptDeleteAt).toLocaleTimeString("en-GB")})`
            : ""}
          . The summary card is memory-only too and auto-deletes on the
          same setting, counted from when it was made (Don&apos;t keep
          gives you 2 minutes to read, copy or share it first).
        </p>
        <div className="row">
          <button
            type="button"
            disabled={!hasTranscript && !state.interim}
            onClick={() => mentra.send("clear-transcript", {})}
          >
            Clear heard words now
          </button>
        </div>
      </section>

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
        <label>
          Keep heard words &amp; summary cards for
          <select
            value={retentionInput}
            onChange={(e) => setRetentionInput(Number(e.target.value))}
          >
            <option value={10}>10 minutes, then auto-delete (default)</option>
            <option value={2}>2 minutes, then auto-delete</option>
            <option value={0}>Don&apos;t keep — heard words deleted after the summary; summary after 2 minutes to read/share</option>
          </select>
        </label>
        <p className="muted small">
          The clock starts when you end the conversation (End &amp;
          summarise), never while you are still talking or paused, and
          a watch long-press interim summary does not delete the heard
          words. Summary cards (final and interim) auto-delete on this
          same setting, counted from when each was made, and are never
          saved on the phone — copy or share one before its time if you
          want to keep it, or clear it now above.
        </p>
        <div className="row">
          <button type="button" className="primary" onClick={saveSettings}>
            Save settings
          </button>
          {settingsSaved && <span className="muted">Saved ✓</span>}
        </div>
        <p className="muted small">
          Get a free key at aistudio.google.com/apikey. When you end a
          conversation (or long-press the watch button to summarise so
          far), the transcript is sent to Google Gemini using your key;
          nothing is sent while you are just talking, and heard words
          are never saved on the phone.
        </p>
      </section>

      {(hasTranscript || state.summary || state.interimSummary) && (
        <div className="row">
          <button type="button" className="danger" onClick={() => mentra.send("clear-all", {})}>
            Clear transcript &amp; summary
          </button>
        </div>
      )}
    </div>
  )
}
