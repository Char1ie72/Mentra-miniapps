import {useEffect, useRef, useState, type JSX} from "react"
import type {AppState, LensDensity} from "../shared/channels"

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [modelInput, setModelInput] = useState("")
  const [cardShowInput, setCardShowInput] = useState(15)
  const [densityInput, setDensityInput] = useState<LensDensity>("dense")
  const [wakeInput, setWakeInput] = useState(true)
  const [retentionInput, setRetentionInput] = useState(10)
  const [questionInput, setQuestionInput] = useState("")
  const [settingsSaved, setSettingsSaved] = useState(false)
  const settingsLoaded = useRef(false)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      setModelInput((prev) => prev || next.model)
      if (!settingsLoaded.current) {
        settingsLoaded.current = true
        setCardShowInput(next.cardShowSec)
        setDensityInput(next.lensDensity)
        setWakeInput(next.wakeWordRequired)
        setRetentionInput(next.historyRetentionMin)
      }
    })
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Boris Lens</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const listening = state.listening

  const saveSettings = () => {
    mentra.send("save-settings", {
      apiKey: apiKeyInput,
      model: modelInput,
      cardShowSec: cardShowInput,
      lensDensity: densityInput,
      wakeWordRequired: wakeInput,
      historyRetentionMin: retentionInput,
    })
    setApiKeyInput("")
    setSettingsSaved(true)
    setTimeout(() => setSettingsSaved(false), 2500)
  }

  const askTyped = () => {
    const q = questionInput.trim()
    if (!q) return
    mentra.send("ask-text", {question: q})
    setQuestionInput("")
  }

  return (
    <div className="app">
      <h1>Boris Lens</h1>
      <p className="muted small">v1.2.0 · say "Hey Boris", answer on the lens</p>
      <p className="status">
        {listening
          ? state.wakeState === "waiting"
            ? '○ Listening — say "Hey Boris"'
            : state.wakeState === "followup"
              ? "● Listening — follow-up window open"
              : "● Listening"
          : "Paused"}
        {state.thinking ? " · Boris is thinking…" : ""}
        {listening && state.startedAt
          ? ` · since ${new Date(state.startedAt).toLocaleTimeString("en-GB")}`
          : ""}
      </p>
      <p className="muted small">
        Gemini requests this session: {state.requestCount} · one request
        per question · answer pages show for {state.cardShowSec}s each,
        auto-advancing, then auto-hide
      </p>

      <p className="notice">
        Honest bit: this isn't literally Boris — he has no endpoint a
        miniapp can call. Answers come from Gemini with a Boris persona,
        using your free key. No access to your email, calendar or
        messages; for those, ask the real Boris in the Muse app.
      </p>

      {!state.hasKey && (
        <p className="notice">
          Add your free Gemini API key in Settings below first — the same
          key as Context Lens works. Stored only on this phone.
        </p>
      )}
      {state.error && <p className="error">{state.error}</p>}
      {state.notice && !state.error && <p className="muted">{state.notice}</p>}

      <div className="row">
        {!listening ? (
          <button type="button" className="primary" onClick={() => mentra.send("start-listening", {})}>
            ▶ Start listening
          </button>
        ) : (
          <button type="button" className="primary" onClick={() => mentra.send("stop-listening", {})}>
            ■ Stop listening
          </button>
        )}
      </div>
      <p className="muted small">
        Start listening, then say "Hey Boris" followed by your
        question, and pause — the pause sends it. Other conversation
        is ignored. After an answer you have about 20 seconds to ask
        a follow-up without the wake word, and follow-ups keep
        context, so "and in miles?" works. Turn your Galaxy Watch
        bezel to page a long answer. Watch button: tap = start/pause
        listening, long press = ask now (next speech needs no wake
        phrase, or answers a collected question straight away). It
        never listens by itself, and
        "Hey Boris" can't launch it while it's closed — open it here
        first.
      </p>
      {listening && state.wakeWordRequired && state.ignoredCount > 0 && (
        <p className="muted small">
          Ignored {state.ignoredCount} thing{state.ignoredCount === 1 ? "" : "s"} not
          starting with "Hey Boris" this session.
        </p>
      )}
      {(state.pendingQuestion || state.interim) && (
        <p className="muted">
          Hearing: {state.pendingQuestion}
          {state.interim ? ` ${state.interim}…` : ""}
        </p>
      )}
      <p className="muted small">
        Last glasses input: {state.lastInput
          ? `${state.lastInput} at ${new Date(state.lastInputAt ?? 0).toLocaleTimeString("en-GB")}`
          : "none yet"}
      </p>
      <p className="muted small">
        Last watch command: {state.lastWatchCommand
          ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
          : "none yet — turn the watch bezel, or tap / long-press the watch button"}
        {state.hasNotificationPermission
          ? ""
          : " · notifications not allowed yet — allow them for Boris Lens in Mentra/Android settings, or watch commands can't reach it"}
      </p>

      <section>
        <h2>Ask by typing</h2>
        <label>
          Question
          <input
            type="text"
            placeholder="Type a question instead"
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
          />
        </label>
        <div className="row">
          <button type="button" disabled={state.thinking || !questionInput.trim()} onClick={askTyped}>
            Ask Boris
          </button>
        </div>
      </section>

      {state.exchanges.length > 0 && (
        <section>
          <h2>Questions &amp; answers</h2>
          {state.exchanges.map((ex) => (
            <div key={ex.id} className={ex.id === state.currentExchangeId ? "card current" : "card"}>
              <p className="card-title">
                {ex.question}
                {ex.id === state.currentExchangeId && state.answerOnLens ? " · on lens" : ""}{" "}
                <span className="time">{new Date(ex.at).toLocaleTimeString("en-GB")}</span>
              </p>
              <p className="card-body">{ex.answer}</p>
              <div className="row">
                <button type="button" onClick={() => mentra.send("show-exchange", {id: ex.id})}>
                  Show on lens
                </button>
                <button type="button" onClick={() => mentra.send("share-exchange", {id: ex.id})}>
                  Share…
                </button>
                {ex.id === state.currentExchangeId && state.pageCount > 1 && (
                  <>
                    <button type="button" disabled={state.page === 0} onClick={() => mentra.send("prev-page", {})}>
                      ‹ Lens page
                    </button>
                    <button type="button" disabled={state.page >= state.pageCount - 1} onClick={() => mentra.send("next-page", {})}>
                      Lens page ›
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      <section>
        <h2>Privacy</h2>
        <p className="muted small">
          Questions &amp; answers are kept in memory only — never
          saved — and auto-delete{" "}
          {state.historyRetentionMin === 0
            ? "shortly after each answer has been shown"
            : `after ${state.historyRetentionMin} minutes`}
          . Follow-ups only use exchanges still within that time.
        </p>
        <div className="row">
          <button type="button" onClick={() => mentra.send("clear-history", {})}>
            Clear Q&amp;A now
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
            placeholder={state.hasKey ? "Leave blank to keep the saved key" : "Paste your free Gemini API key"}
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
          />
        </label>
        <label>
          Gemini model
          <input type="text" autoComplete="off" value={modelInput} onChange={(e) => setModelInput(e.target.value)} />
        </label>
        <label>
          Seconds per answer page
          <select value={cardShowInput} onChange={(e) => setCardShowInput(Number(e.target.value))}>
            <option value={10}>10 seconds</option>
            <option value={15}>15 seconds</option>
            <option value={30}>30 seconds</option>
            <option value={60}>60 seconds</option>
          </select>
        </label>
        <label>
          Wake word
          <select value={wakeInput ? "on" : "off"} onChange={(e) => setWakeInput(e.target.value === "on")}>
            <option value="on">Required — only answer "Hey Boris …" (default)</option>
            <option value="off">Off — answer any question while listening</option>
          </select>
        </label>
        <label>
          Keep questions &amp; answers for
          <select value={retentionInput} onChange={(e) => setRetentionInput(Number(e.target.value))}>
            <option value={10}>10 minutes, then auto-delete (default)</option>
            <option value={2}>2 minutes, then auto-delete</option>
            <option value={0}>Don&apos;t keep — clear shortly after each answer</option>
          </select>
        </label>
        <label>
          Lens text density
          <select value={densityInput} onChange={(e) => setDensityInput(e.target.value as LensDensity)}>
            <option value="comfortable">Comfortable — ~32 words/page</option>
            <option value="dense">Dense — ~38 words/page (default)</option>
            <option value="maximum">Maximum — ~43 words/page</option>
          </select>
        </label>
        <div className="row">
          <button type="button" className="primary" onClick={saveSettings}>
            Save settings
          </button>
          {settingsSaved && <span className="muted">Saved ✓</span>}
        </div>
        <p className="muted small">
          Get a free key at aistudio.google.com/apikey. Each question is
          one Gemini request, sent with the last few exchanges still
          within the retention time above, for follow-up context.
          Nothing is sent while paused.
        </p>
      </section>
    </div>
  )
}
