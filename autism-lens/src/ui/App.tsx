import {useEffect, useRef, useState, type JSX} from "react"
import type {AppState, LensDensity} from "../shared/channels"

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [modelInput, setModelInput] = useState("")
  const [profileInput, setProfileInput] = useState("")
  const [intervalInput, setIntervalInput] = useState(40)
  const [cardShowInput, setCardShowInput] = useState(10)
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
        setProfileInput(next.personProfile)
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
        <h1>Autism Lens</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const listening = state.listening

  const saveSettings = () => {
    mentra.send("save-settings", {
      apiKey: apiKeyInput,
      model: modelInput,
      personProfile: profileInput,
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
      <h1>Autism Lens</h1>
      <p className="muted small">v1.1.0 · communication support · watch bezel + button</p>
      <p className="status">
        {listening ? "● Listening" : state.paused ? "○ Paused" : "Ready"}
        {state.thinking ? " · thinking how to help…" : ""}
        {listening && state.startedAt
          ? ` · since ${new Date(state.startedAt).toLocaleTimeString("en-GB")}`
          : ""}
      </p>
      <p className="muted small">
        Gemini requests this session: {state.requestCount} · new speech
        since last check: {state.newWords} words ·{" "}
        {state.pace === "fast"
          ? "Fast pace: checks on a 1.3s pause, at most every 11s"
          : `Normal pace: checks every ${state.intervalSec}s`}{" "}
        · card pages show on the lens for {state.cardShowSec}s each
        (Fast caps a page at 9s), auto-advancing, then the card
        auto-hides
      </p>

      {!state.hasKey && (
        <p className="notice">
          Add your free Gemini API key in Settings below before your first
          card. The same key as your other lens apps can be reused. The key
          is stored only on this phone.
        </p>
      )}
      <p className="notice">Last decision: {state.lastCheckResult}{state.lastCheckAt ? ` · ${new Date(state.lastCheckAt).toLocaleTimeString("en-GB")}` : ""} · heard {state.heardWords} words this session{state.lastHeardAt ? ` · last heard ${new Date(state.lastHeardAt).toLocaleTimeString("en-GB")}` : " · nothing heard yet"}</p>
      {state.lastRawReply ? <p className="notice">Last Gemini reply: {state.lastRawReply}</p> : null}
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
          onClick={() => mentra.send("help-now", {})}
        >
          Help now
        </button>
      </div>
      <p className="muted small">
        Autism Lens only listens while switched on — it never starts
        by itself, and Help now does not start it either. Tap the watch
        button to start/pause (pausing keeps the session, tapping again
        resumes), long-press it for Help now while listening, or use
        Start/Stop listening and Help now here. The lens only ever
        shows a listening/paused indicator or a card — no transcript is
        shown anywhere, and what was heard is forgotten when you stop.
        Card pages turn by themselves, then the card disappears;
        turning your Galaxy Watch bezel turns its pages manually
        (auto-turning pauses briefly after a bezel turn). Temple taps
        may not be delivered by Mentra on the G1, so they are not
        relied on; the diagnostic lines below show what arrives.
        (Double tap remains Mentra's screen-off gesture.)
      </p>
      <p className="muted small">
        Page 1 of each card puts what they may mean and one clear
        calm line you could say together, so you can act straight
        away. Deeper pages follow: why (the cues behind the reading),
        an alternative phrasing, what to avoid or watch for, and a
        confidence level with a checking question when unsure.
        Cards are possibilities, not facts about how someone feels —
        the person themselves is the authority, so check with them.
        Automatic checks stay quiet when the exchange already seems
        clear; Help now always gives a best-effort card.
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
          : " · notifications not allowed yet — allow them for Autism Lens in Mentra/Android settings, or the bezel can't reach it"}
      </p>
      <p className="muted small">
        Last watch command: {state.lastWatchCommand
          ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
          : "none yet — tap the watch button (start/pause) or long-press it (Help now, while listening) while this app is open"}
      </p>

      {state.cards.length > 0 && (
        <section>
          <h2>Help cards</h2>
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
              <p className="card-body">{card.body}</p>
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

      <section>
        <h2>Heard words</h2>
        <p className="muted small">
          No transcript is shown or saved. Heard words stay in memory
          only and auto-delete after{" "}
          {state.transcriptRetentionMin === 0
            ? "each card"
            : `${state.transcriptRetentionMin} minutes`}
          , and always when you press Stop.
        </p>
        <div className="row">
          <button type="button" onClick={() => mentra.send("clear-transcript", {})}>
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
          What helps this person (optional)
          <textarea
            rows={4}
            maxLength={600}
            placeholder="e.g. Prefers direct wording, one question at a time, needs a minute to think, dislikes sudden plan changes, quieter space helps"
            value={profileInput}
            onChange={(e) => setProfileInput(e.target.value)}
          />
        </label>
        <p className="muted small">
          Your own notes about this person&apos;s communication
          preferences. They are stored only on this phone, sent to
          Gemini with each card request so advice fits this person
          rather than a stereotype, and never shown on the lens. Keep
          them to what helps communication — no medical details needed.
          Clear the box and save to remove them.
        </p>
        <label>
          Seconds per card page
          <select
            value={cardShowInput}
            onChange={(e) => setCardShowInput(Number(e.target.value))}
          >
            <option value={8}>8 seconds</option>
            <option value={10}>10 seconds (default)</option>
            <option value={15}>15 seconds</option>
            <option value={30}>30 seconds</option>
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
            <option value="fast">Fast — on a 1.3s pause, at most every 11s (default)</option>
            <option value="normal">Normal — on a 2.0s pause, slower, fewer requests</option>
          </select>
        </label>
        <label>
          Normal-pace check every
          <select
            value={intervalInput}
            onChange={(e) => setIntervalInput(Number(e.target.value))}
          >
            <option value={30}>30 seconds</option>
            <option value={40}>40 seconds (default)</option>
            <option value={45}>45 seconds</option>
            <option value={60}>60 seconds</option>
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
          only the latest ~90 seconds / ~120 words heard (plus your
          &quot;What helps this person&quot; notes, if set) are sent to
          Google Gemini using your key each time a card is checked —
          only when at least 6 new words have been heard, or when you
          tap Help now. Nothing is sent while paused, heard words are
          never stored, and they are cleared when you stop. Help cards
          are memory-only too and auto-delete on the retention setting
          above. Each check is one request against your free-tier
          allowance; Fast pace is at most ~5 a minute while talking,
          usually far fewer, and a rate limit backs checks off
          automatically.
        </p>
      </section>

      {state.cards.length > 0 && (
        <div className="row">
          <button type="button" className="danger" onClick={() => mentra.send("clear-all", {})}>
            Clear cards + heard words (stops listening)
          </button>
        </div>
      )}
    </div>
  )
}
