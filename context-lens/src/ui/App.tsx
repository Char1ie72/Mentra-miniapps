import {useEffect, useRef, useState, type JSX} from "react"
import type {AppState, LensDensity} from "../shared/channels"

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [modelInput, setModelInput] = useState("")
  const [intervalInput, setIntervalInput] = useState(45)
  const [cardShowInput, setCardShowInput] = useState(15)
  const [densityInput, setDensityInput] = useState<LensDensity>("dense")
  const [paceInput, setPaceInput] = useState<"fast" | "normal">("fast")
  const [retentionInput, setRetentionInput] = useState(10)
  const [settingsSaved, setSettingsSaved] = useState(false)
  const settingsLoaded = useRef(false)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      setModelInput((prev) => prev || next.model)
      if (!settingsLoaded.current) {
        settingsLoaded.current = true
        setIntervalInput(next.intervalSec)
        setCardShowInput(next.cardShowSec)
        setDensityInput(next.lensDensity)
        setPaceInput(next.pace)
        setRetentionInput(next.transcriptRetentionMin)
      }
    })
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Context Lens</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const listening = state.listening
  const hasTranscript = state.lines.length > 0

  const saveSettings = () => {
    mentra.send("save-settings", {
      apiKey: apiKeyInput,
      model: modelInput,
      intervalSec: intervalInput,
      cardShowSec: cardShowInput,
      lensDensity: densityInput,
      pace: paceInput,
      transcriptRetentionMin: retentionInput,
    })
    setApiKeyInput("")
    setSettingsSaved(true)
    setTimeout(() => setSettingsSaved(false), 2500)
  }

  return (
    <div className="app">
      <h1>Context Lens</h1>
      <p className="muted small">v1.6.0 · short, current-topic cards · adds new info, never repeats · watch bezel + button</p>
      <p className="status">
        {listening ? "● Listening" : state.paused ? "○ Paused" : "Ready"}
        {state.thinking ? " · thinking of a card…" : ""}
        {listening && state.startedAt
          ? ` · since ${new Date(state.startedAt).toLocaleTimeString("en-GB")}`
          : ""}
      </p>
      <p className="muted small">
        Gemini requests this session: {state.requestCount} · new speech
        since last card check: {state.newWords}/{state.minNewWords} words ·{" "}
        {state.pace === "fast" ? "Fast pace: card on a pause in speech" : `checks every ${state.intervalSec}s`} · card pages show on the
        lens for {state.cardShowSec}s each, auto-advancing, then the
        card auto-hides
      </p>

      {!state.hasKey && (
        <p className="notice">
          Add your free Gemini API key in Settings below before your first
          card. The same key as Conversation Summary can be reused. The key
          is stored only on this phone.
        </p>
      )}
      {state.error && <p className="error">{state.error}</p>}
      {state.notice && !state.error && <p className="muted">{state.notice}</p>}
      {state.lastCheckResult && <p className="muted small">Status: {state.lastCheckResult}{state.lastCheckAt ? ` · ${new Date(state.lastCheckAt).toLocaleTimeString("en-GB")}` : ""}</p>}
      {state.lastRawReply && <p className="muted small">Last Gemini reply: {state.lastRawReply}</p>}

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
          <button
            type="button"
            onClick={() => mentra.send("stop-listening", {})}
          >
            ■ Stop
          </button>
        )}
        <button
          type="button"
          disabled={!listening || state.thinking}
          onClick={() => mentra.send("deepen-now", {})}
        >
          Deepen now
        </button>
      </div>
      <p className="muted small">
        Context Lens only listens while switched on — it never starts by
        itself. Controls are on your phone and your watch: tap the watch button to start/pause (pausing keeps the session, tapping again resumes), long-press it for Deepen now straight away, or use Start/Stop listening here,
        Deepen now, and Show on lens on any card below. The lens only
        ever shows a listening/paused indicator or a card (card pages
        turn by themselves every {state.cardShowSec} seconds, then the
        card disappears) — the transcript
        below stays on your phone. While a card is on the lens, turning
        your Galaxy Watch bezel turns its pages (auto-turning pauses
        briefly after a bezel turn). Temple taps may not be delivered by
        Mentra on the G1, so they are not relied on; the diagnostic lines
        below show what arrives. (Double tap remains Mentra's
        screen-off gesture.)
      </p>
      <p className="muted small">
        Last glasses input: {state.lastInput
          ? `${state.lastInput} at ${new Date(state.lastInputAt ?? 0).toLocaleTimeString("en-GB")}`
          : "none yet"}
      </p>
      <p className="muted small">
        Last bezel command: {state.lastBezelCommand
          ? `${state.lastBezelCommand} at ${new Date(state.lastBezelAt ?? 0).toLocaleTimeString("en-GB")} · ${state.bezelCount} received · ${state.bezelNote}`
          : "none yet — turn the watch bezel while a card is on the lens"}
        {state.hasNotificationPermission
          ? ""
          : " · notifications not allowed yet — allow them for Context Lens in Mentra/Android settings, or the bezel can't reach it"}
      </p>
      <p className="muted small">
        Last watch command: {state.lastWatchCommand
          ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
          : "none yet — tap the watch button (start/pause) or long-press it (Deepen now) while this app is open"}
      </p>

      {state.cards.length > 0 && (
        <section>
          <h2>Cards</h2>
          <p className="muted small">
            Cards are memory-only and never saved. They auto-delete{" "}
            {state.transcriptRetentionMin === 0
              ? "as soon as they leave the lens (Don\'t keep)"
              : `after ${state.transcriptRetentionMin} minutes`}
            .
          </p>
          <div className="row">
            <button type="button" onClick={() => mentra.send("clear-cards", {})}>
              Clear cards now
            </button>
          </div>
          {state.cards.map((card) => (
            <div
              key={card.id}
              className={
                card.id === state.currentCardId ? "card current" : "card"
              }
            >
              <p className="card-title">
                {card.title}
                {card.id === state.currentCardId && state.cardOnLens
                  ? " · on lens"
                  : ""}{" "}
                <span className="time">
                  {new Date(card.at).toLocaleTimeString("en-GB")} ·{" "}
                  {card.body.split(/\s+/).filter(Boolean).length} words
                </span>
              </p>
              {card.keyPoint && <p className="card-body"><strong>New:</strong> {card.keyPoint}</p>}
              <p className="card-body">{card.body}</p>
              {card.confidence && <p className="muted small">Confidence: {card.confidence}</p>}
              <div className="row">
                <button
                  type="button"
                  onClick={() => mentra.send("show-card", {id: card.id})}
                >
                  Show on lens
                </button>
                <button
                  type="button"
                  onClick={() => mentra.send("share-card", {id: card.id})}
                >
                  Share…
                </button>
                {card.id === state.currentCardId && state.pageCount > 1 && (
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
            </div>
          ))}
        </section>
      )}

      {(hasTranscript || state.interim || state.listening || state.paused) && (
        <section>
          <h2>Transcript (last 2 minutes only)</h2>
          <p className="muted small">
            Heard words are never saved. They auto-delete after{" "}
            {state.transcriptRetentionMin === 0
              ? "each card"
              : `${state.transcriptRetentionMin} minutes`}
            , and always when you press Stop. Cards follow the same
            auto-delete setting and are never saved.
          </p>
          <div className="row">
            <button type="button" onClick={() => mentra.send("clear-transcript", {})}>
              Clear heard words now
            </button>
          </div>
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
        <label>
          Seconds per card page
          <select
            value={cardShowInput}
            onChange={(e) => setCardShowInput(Number(e.target.value))}
          >
            <option value={10}>10 seconds</option>
            <option value={15}>15 seconds</option>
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
            <option value="comfortable">Comfortable — ~32 words/page</option>
            <option value="dense">Dense — ~38 words/page (default)</option>
            <option value="maximum">Maximum — ~43 words/page</option>
          </select>
        </label>
        <p className="muted small">
          Card pages fill the glasses' full 5-line display. Denser
          settings pack more words on each page; the font size itself
          can't be changed on the G1. If lines get cut off on the
          glasses, step down a density and save — a card currently
          showing reflows straight away.
        </p>
        <label>
          Pace
          <select value={paceInput} onChange={(e) => setPaceInput(e.target.value as "fast" | "normal")}>
            <option value="fast">Fast — card on a pause in speech (default)</option>
            <option value="normal">Normal — timed checks</option>
          </select>
        </label>
        <label>
          Check for a new card every (Normal pace)
          <select
            value={intervalInput}
            onChange={(e) => setIntervalInput(Number(e.target.value))}
          >
            <option value={30}>30 seconds</option>
            <option value={45}>45 seconds</option>
            <option value={60}>60 seconds</option>
            <option value={90}>90 seconds</option>
          </select>
        </label>
        <label>
          Keep heard words and cards for
          <select value={retentionInput} onChange={(e) => setRetentionInput(Number(e.target.value))}>
            <option value={10}>10 minutes, then auto-delete (default)</option>
            <option value={2}>2 minutes, then auto-delete</option>
            <option value={0}>Don&apos;t keep — heard words clear after each card; cards delete when they leave the lens</option>
          </select>
        </label>
        <p className="muted small">
          Heard words are kept only in memory, never saved on the phone,
          and are auto-deleted after the time above (and always when you
          press Stop). Cards follow the same setting: memory-only,
          never saved, auto-deleted after the time above — or, on
          Don&apos;t keep, as soon as they leave the lens.
        </p>
        <div className="row">
          <button type="button" className="primary" onClick={saveSettings}>
            Save settings
          </button>
          {settingsSaved && <span className="muted">Saved ✓</span>}
        </div>
        <p className="muted small">
          Get a free key at aistudio.google.com/apikey. While listening,
          chunks of the transcript (the last ~300 words) are sent to Google
          Gemini using your key each time a card is checked. Nothing is
          sent while paused. Shorter intervals mean more requests against
          your free-tier allowance. Deeper cards use more output tokens
          per request, but each card check is still just one request.
        </p>
      </section>

      {(hasTranscript || state.cards.length > 0) && (
        <div className="row">
          <button type="button" className="danger" onClick={() => mentra.send("clear-all", {})}>
            Clear transcript &amp; cards
          </button>
        </div>
      )}
    </div>
  )
}
