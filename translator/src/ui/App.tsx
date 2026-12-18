import {useEffect, useRef, useState, type JSX} from "react"
import type {AppState, LensDensity, Pace} from "../shared/channels"

const TARGET_OPTIONS: Array<{code: string; label: string}> = [
  {code: "en-US", label: "English"},
  {code: "es-ES", label: "Spanish"},
  {code: "fr-FR", label: "French"},
  {code: "de-DE", label: "German"},
  {code: "it-IT", label: "Italian"},
  {code: "pt-PT", label: "Portuguese"},
  {code: "nl-NL", label: "Dutch"},
  {code: "pl-PL", label: "Polish"},
  {code: "ja-JP", label: "Japanese"},
  {code: "zh-CN", label: "Chinese"},
  {code: "ko-KR", label: "Korean"},
  {code: "ar-SA", label: "Arabic"},
  {code: "hi-IN", label: "Hindi"},
  {code: "ru-RU", label: "Russian"},
]

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian",
  pt: "Portuguese", nl: "Dutch", pl: "Polish", ja: "Japanese", zh: "Chinese",
  ko: "Korean", ar: "Arabic", hi: "Hindi", ru: "Russian", tr: "Turkish",
  sv: "Swedish", da: "Danish", no: "Norwegian", nb: "Norwegian", fi: "Finnish",
  el: "Greek", cs: "Czech", uk: "Ukrainian", vi: "Vietnamese", th: "Thai",
  id: "Indonesian", ur: "Urdu", bn: "Bengali", ta: "Tamil", te: "Telugu",
  fa: "Persian", he: "Hebrew", ro: "Romanian", hu: "Hungarian", ca: "Catalan",
}

function languageName(code: string): string {
  if (!code) return "?"
  const base = code.toLowerCase().split(/[-_]/)[0]
  return LANGUAGE_NAMES[base] ?? code
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [targetInput, setTargetInput] = useState("en-US")
  const [hideInput, setHideInput] = useState(15)
  const [densityInput, setDensityInput] = useState<LensDensity>("dense")
  const [paceInput, setPaceInput] = useState<Pace>("fast")
  const [retentionInput, setRetentionInput] = useState(10)
  const [settingsSaved, setSettingsSaved] = useState(false)
  const settingsLoaded = useRef(false)

  useEffect(() => {
    const unsub = mentra.on("state", (next) => {
      setState(next)
      if (!settingsLoaded.current) {
        settingsLoaded.current = true
        setTargetInput(next.targetLanguage)
        setHideInput(next.hideSec)
        setDensityInput(next.lensDensity)
        setPaceInput(next.pace)
        setRetentionInput(next.historyRetentionMin)
      }
    })
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Translator</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const listening = state.listening

  const saveSettings = () => {
    mentra.send("save-settings", {
      targetLanguage: targetInput,
      hideSec: hideInput,
      lensDensity: densityInput,
      pace: paceInput,
      historyRetentionMin: retentionInput,
    })
    setSettingsSaved(true)
    setTimeout(() => setSettingsSaved(false), 2500)
  }

  return (
    <div className="app">
      <h1>Translator</h1>
      <p className="muted small">v1.2.0 · auto-detect · fast HUD · watch bezel + button · auto-delete history</p>
      <p className="status">
        {listening ? "● Listening" : "Paused"}
        {listening && state.startedAt
          ? ` · since ${new Date(state.startedAt).toLocaleTimeString("en-GB")}`
          : ""}
      </p>
      <p className="muted small">
        Translating into {languageName(state.targetLanguage)} ·{" "}
        {state.translationCount} translations this session · finished
        translations show on the lens for {state.hideSec}s per page, then
        disappear
      </p>

      {state.error && <p className="error">{state.error}</p>}
      {state.notice && !state.error && <p className="muted">{state.notice}</p>}

      <div className="row">
        {!listening ? (
          <button
            type="button"
            className="primary"
            onClick={() => mentra.send("start-listening", {})}
          >
            ▶ Start listening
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
      </div>
      <p className="muted small">
        The spoken language is detected automatically — nothing to tick in
        advance, and no API key. Translator only listens while switched
        on; it never starts by itself. The lens shows just a listening
        indicator, then the translation (with a small language label)
        while the person speaks and for {state.hideSec} seconds after.
        Long translations page by themselves, or turn your Galaxy Watch
        bezel to page through one. Watch button: tap = start/pause
        listening, long press = show the last translation again. Speech already in{" "}
        {languageName(state.targetLanguage)} is ignored. Controls are
        here on your phone; temple taps may not be delivered by Mentra on
        the G1, so they are not relied on. (Double tap remains Mentra's
        screen-off gesture.)
      </p>
      <p className="muted small">
        Ignored {state.ignoredCount} event{state.ignoredCount === 1 ? "" : "s"}{" "}
        already in {languageName(state.targetLanguage)} this session
        {state.lastSourceSeen
          ? ` · Mentra last reported source "${state.lastSourceSeen}"`
          : " · Mentra has not reported a source language yet"}
      </p>
      <p className="muted small">
        Last translation event: {state.lastEventAt
          ? `${state.lastEventKind} at ${new Date(state.lastEventAt).toLocaleTimeString("en-GB")}${state.lastRenderMs !== null ? ` · lens update ${state.lastRenderMs}ms` : ""}`
          : "none yet"}
      </p>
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
          : " · notifications not allowed yet — allow them for Translator in Mentra/Android settings, or watch commands can't reach it"}
      </p>

      <p className="muted small">
        Translations and the original speech are kept in memory only,
        never saved, and auto-delete after{" "}
        {state.historyRetentionMin === 0
          ? "a brief window — Don't keep is on, so they are not added to history at all; the last translation is held only shortly after it leaves the lens so a watch long press can re-show it, then it is deleted"
          : `${state.historyRetentionMin} minutes`}
        .
      </p>
      <div className="row">
        <button
          type="button"
          onClick={() => mentra.send("clear-history", {})}
        >
          Clear now
        </button>
      </div>

      {state.interim && (
        <section>
          <h2>Translating…</h2>
          <div className="card current">
            <p className="card-title">
              {languageName(state.interimSource)} →{" "}
              {languageName(state.targetLanguage)}
            </p>
            <p className="card-body">{state.interim}…</p>
          </div>
        </section>
      )}

      {state.history.length > 0 && (
        <section>
          <h2>Translations</h2>
          {state.history.map((item) => (
            <div
              key={item.id}
              className={item.id === state.currentId ? "card current" : "card"}
            >
              <p className="card-title">
                {languageName(item.sourceLanguage)} →{" "}
                {languageName(item.targetLanguage)}
                {item.id === state.currentId && state.onLens ? " · on lens" : ""}{" "}
                <span className="time">
                  {new Date(item.at).toLocaleTimeString("en-GB")}
                </span>
              </p>
              <p className="card-body">{item.text}</p>
              {item.originalText && (
                <p className="muted small">Heard: {item.originalText}</p>
              )}
              <div className="row">
                <button
                  type="button"
                  onClick={() => mentra.send("show-item", {id: item.id})}
                >
                  Show on lens
                </button>
                <button
                  type="button"
                  onClick={() => mentra.send("share-item", {id: item.id})}
                >
                  Share…
                </button>
                {item.id === state.currentId && state.pageCount > 1 && (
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
        <h2>Settings</h2>
        <label>
          Translate into
          <select
            value={targetInput}
            onChange={(e) => setTargetInput(e.target.value)}
          >
            {TARGET_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seconds per translation page on the lens
          <select
            value={hideInput}
            onChange={(e) => setHideInput(Number(e.target.value))}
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
        <label>
          Pace
          <select
            value={paceInput}
            onChange={(e) => setPaceInput(e.target.value as Pace)}
          >
            <option value="fast">Fast — words appear as they are translated (default)</option>
            <option value="normal">Normal</option>
          </select>
        </label>
        <label>
          Keep translations for
          <select
            value={retentionInput}
            onChange={(e) => setRetentionInput(Number(e.target.value))}
          >
            <option value={10}>10 minutes, then auto-delete (default)</option>
            <option value={2}>2 minutes, then auto-delete</option>
            <option value={0}>Don&apos;t keep — clear shortly after shown</option>
          </select>
        </label>
        <p className="muted small">
          Translations fill the glasses' full 5-line display. If lines get
          cut off on the glasses, step down a density and save.
        </p>
        <div className="row">
          <button type="button" className="primary" onClick={saveSettings}>
            Save settings
          </button>
          {settingsSaved && <span className="muted">Saved ✓</span>}
        </div>
        <p className="muted small">
          While listening, speech is transcribed and translated by
          Mentra's cloud, which detects the source language for you.
          Nothing is sent while paused, no API key is needed, and
          translations plus the original speech are kept in memory
          only — never saved — and auto-delete after the time above.
          With Don&apos;t keep they never enter history; the last one
          is held only briefly after leaving the lens for a watch
          long-press re-show, then deleted.
        </p>
      </section>

      {state.history.length > 0 && (
        <div className="row">
          <button
            type="button"
            className="danger"
            onClick={() => mentra.send("clear-all", {})}
          >
            Clear all &amp; stop listening
          </button>
        </div>
      )}
    </div>
  )
}
