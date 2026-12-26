import {useEffect, useRef, useState, type JSX} from "react"
import type {AppState, LensDensity} from "../shared/channels"

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [modelInput, setModelInput] = useState("")
  const [retentionInput, setRetentionInput] = useState(10)
  const [holdInput, setHoldInput] = useState(20)
  const [pauseInput, setPauseInput] = useState(700)
  const [densityInput, setDensityInput] = useState<LensDensity>("dense")
  const [settingsSaved, setSettingsSaved] = useState(false)
  const settingsLoaded = useRef(false)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      setModelInput((prev) => prev || next.model)
      if (!settingsLoaded.current) {
        settingsLoaded.current = true
        setRetentionInput(next.retentionMin)
        setHoldInput(next.answerHoldSec)
        setPauseInput(next.pauseMs)
        setDensityInput(next.lensDensity)
      }
    })
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Quiz Lens</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const listening = state.listening

  const saveSettings = () => {
    mentra.send("save-settings", {
      apiKey: apiKeyInput,
      model: modelInput,
      retentionMin: retentionInput,
      answerHoldSec: holdInput,
      pauseMs: pauseInput,
      lensDensity: densityInput,
    })
    setApiKeyInput("")
    setSettingsSaved(true)
    setTimeout(() => setSettingsSaved(false), 2500)
  }

  return (
    <div className="app">
      <h1>Quiz Lens</h1>
      <p className="muted small">v1.0.0 · fast quiz answers · watch tap + long press</p>
      <p className="status">
        {listening ? "● Listening" : state.paused ? "○ Paused" : "Ready"}
        {state.thinking ? " · thinking…" : ""}
        {state.lastLatencyMs !== null
          ? ` · last answer in ${(state.lastLatencyMs / 1000).toFixed(1)}s`
          : ""}
      </p>

      {!state.hasKey && (
        <p className="notice">
          Add your free Gemini API key in Settings below before your first
          answer. The same key as your other lens apps can be reused. The
          key is stored only on this phone.
        </p>
      )}
      {state.error && <p className="error">{state.error}</p>}
      {state.notice && !state.error && <p className="muted">{state.notice}</p>}

      <div className="row">
        {!listening ? (
          <button
            type="button"
            className="primary"
            onClick={() => mentra.send("start-listening", {})}
          >
            {state.paused ? "▶ Resume listening" : "▶ Start listening"}
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            onClick={() => mentra.send("stop-listening", {})}
          >
            ■ Stop listening
          </button>
        )}
        {state.paused && (
          <button type="button" onClick={() => mentra.send("stop-listening", {})}>
            ■ Stop
          </button>
        )}
        <button
          type="button"
          disabled={!listening}
          onClick={() => mentra.send("answer-now", {})}
        >
          Answer now
        </button>
      </div>
      <p className="muted small">
        Watch: tap the button to start/pause, long-press for Answer now
        while listening, bezel pages only if a long answer spills over.
        Quiz Lens only listens while switched on and never resumes by
        itself. It answers as soon as a question sounds complete — often
        before the host has finished the pause — and shows
        “Thinking…” on the lens straight away, then the answer with a
        short echo of the question. “~ likely” or “~ guess” means it is
        not sure. Nothing is saved: heard words, questions and answers
        live in memory only, auto-delete after{" "}
        {state.retentionMin === 0
          ? "each answer (Don’t keep)"
          : `${state.retentionMin} minutes`}
        , and clear when you press Stop.
      </p>

      <section>
        <h2>Last question &amp; answer</h2>
        {state.lastQuestion ? (
          <p className="notice">
            Q: {state.lastQuestion}
            <br />
            A: {state.lastAnswer || "…"}
            {state.lastLatencyMs !== null
              ? ` · ${state.lastLatencyMs}ms from question detected to answer shown`
              : ""}
          </p>
        ) : (
          <p className="muted small">No question answered yet this session.</p>
        )}
        {state.answers.length > 0 && (
          <>
            <p className="muted small">
              Recent answers (memory only, auto-delete as above):
            </p>
            {state.answers.slice(0, 8).map((a) => (
              <div
                key={a.id}
                className={a.id === state.currentAnswerId ? "card current" : "card"}
              >
                <p className="card-title">
                  ▶ {a.answer}
                  {a.confidence !== "sure" ? ` · ~ ${a.confidence}` : ""}{" "}
                  <span className="time">
                    {new Date(a.at).toLocaleTimeString("en-GB")} · {a.latencyMs}ms
                  </span>
                </p>
                <p className="card-body">Q: {a.question}</p>
                <div className="row">
                  <button
                    type="button"
                    onClick={() => mentra.send("show-answer", {id: a.id})}
                  >
                    Show on lens
                  </button>
                </div>
              </div>
            ))}
          </>
        )}
      </section>

      <section>
        <h2>Diagnostics</h2>
        <p className="notice">
          Last decision: {state.lastDecision}
          {state.lastDecisionAt
            ? ` · ${new Date(state.lastDecisionAt).toLocaleTimeString("en-GB")}`
            : ""}
          <br />
          Gemini requests this session: {state.requestCount} (one per
          question answered)
          {state.lastError ? (
            <>
              <br />
              Last error: {state.lastError}
            </>
          ) : null}
        </p>
        <p className="muted small">
          Last heard (phone only, auto-deletes):{" "}
          {state.lastHeardText
            ? `“${state.lastHeardText}”`
            : "nothing heard yet"}
          {state.lastHeardAt
            ? ` · ${new Date(state.lastHeardAt).toLocaleTimeString("en-GB")}`
            : ""}
        </p>
        <p className="muted small">
          Last watch command:{" "}
          {state.lastWatchCommand
            ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
            : "none yet — tap the watch button (start/pause) or long-press it (Answer now) while this app is open"}
          <br />
          Last bezel command:{" "}
          {state.lastBezelCommand
            ? `${state.lastBezelCommand} · ${state.bezelCount} received · ${state.bezelNote}`
            : "none yet"}
          {state.hasNotificationPermission
            ? ""
            : " · notifications not allowed yet — allow them for Quiz Lens in Mentra/Android settings, or watch commands can't reach it"}
          <br />
          Last glasses input:{" "}
          {state.lastInput
            ? `${state.lastInput} at ${new Date(state.lastInputAt ?? 0).toLocaleTimeString("en-GB")}`
            : "none yet (temple taps are not relied on)"}
        </p>
        <div className="row">
          <button type="button" onClick={() => mentra.send("clear-heard", {})}>
            Clear heard words now
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => mentra.send("clear-all", {})}
          >
            Clear everything (stops listening)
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
          Answer speed (pause before answering)
          <select
            value={pauseInput}
            onChange={(e) => setPauseInput(Number(e.target.value))}
          >
            <option value={500}>Fastest — 0.5s pause</option>
            <option value={700}>Fast — 0.7s pause (default)</option>
            <option value={1000}>Steadier — 1.0s pause (waits for options)</option>
          </select>
        </label>
        <p className="muted small">
          A question ending in “?” or with all four options read out is
          answered immediately without waiting for the pause. If answers
          arrive before the options are read, choose Steadier; if they
          feel late, choose Fastest.
        </p>
        <label>
          Answer stays on lens for
          <select
            value={holdInput}
            onChange={(e) => setHoldInput(Number(e.target.value))}
          >
            <option value={10}>10 seconds</option>
            <option value={20}>20 seconds (default)</option>
            <option value={30}>30 seconds</option>
            <option value={60}>60 seconds</option>
          </select>
        </label>
        <label>
          Lens text density
          <select
            value={densityInput}
            onChange={(e) => setDensityInput(e.target.value as LensDensity)}
          >
            <option value="comfortable">Comfortable — wider spacing</option>
            <option value="dense">Dense — default</option>
            <option value="maximum">Maximum — most packed</option>
          </select>
        </label>
        <label>
          Keep heard words, questions and answers for
          <select
            value={retentionInput}
            onChange={(e) => setRetentionInput(Number(e.target.value))}
          >
            <option value={10}>10 minutes, then auto-delete (default)</option>
            <option value={2}>2 minutes, then auto-delete</option>
            <option value={0}>
              Don&apos;t keep — clear after each answer; answers delete when
              they leave the lens
            </option>
          </select>
        </label>
        <div className="row">
          <button type="button" className="primary" onClick={saveSettings}>
            Save settings
          </button>
          {settingsSaved && <span className="muted">Saved ✓</span>}
        </div>
        <p className="muted small">
          Get a free key at aistudio.google.com/apikey. While listening,
          only the detected question (plus any options heard) is sent to
          Google Gemini using your key — one request per question.
          Nothing is sent while paused, and nothing heard is ever saved:
          heard words, questions and answers are memory-only and
          auto-delete as set above. Expect the answer a second or two
          after the question ends: speech recognition plus the Gemini
          round trip cannot be literally instant, but the lens shows
          “Thinking…” the moment a question is spotted.
        </p>
      </section>
    </div>
  )
}
