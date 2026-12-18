import {useEffect, useState, type JSX} from "react"
import type {AppState} from "../shared/channels"

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

export function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [songInput, setSongInput] = useState("")
  const [artistInput, setArtistInput] = useState("")
  const [pasteTitle, setPasteTitle] = useState("")
  const [pasteText, setPasteText] = useState("")

  useEffect(() => {
    const unsub = mentra.on("state", (next) => setState(next))
    mentra.send("request-state", {})
    return unsub
  }, [])

  if (!state) {
    return (
      <div className="app">
        <h1>Karaoke Lens</h1>
        <p className="muted">Connecting to the glasses…</p>
      </div>
    )
  }

  const song = state.song
  const current = state.currentLine >= 0 ? state.lines[state.currentLine] : null
  const next = state.lines[state.currentLine + 1] ?? null

  const doSearch = () => {
    if (!songInput.trim() && !artistInput.trim()) return
    mentra.send("search", {song: songInput, artist: artistInput})
  }

  return (
    <div className="app">
      <h1>Karaoke Lens</h1>
      <p className="muted small">v1.0.2 · lyrics on the lens, in time with the song</p>
      <p className="status">
        {song
          ? `${state.playing ? "▶" : state.finished ? "♪ finished" : "⏸"} ${song.title} — ${song.artist}`
          : "No song loaded"}
        {song && state.lines.length > 0
          ? ` · line ${Math.max(state.currentLine + 1, 0)}/${state.lines.length} · ${formatTime(state.positionSec)}${song.durationSec > 0 ? ` / ${formatTime(song.durationSec)}` : ""}`
          : ""}
      </p>

      {state.error && <p className="error">{state.error}</p>}
      {state.notice && !state.error && <p className="notice">{state.notice}</p>}

      {song && (
        <section>
          <div className="card current">
            <p className="card-title">{current ? `▶ ${current.text || "♪ ♪ ♪"}` : "♪ intro…"}</p>
            {next && <p className="card-body muted">{next.text || "♪ ♪ ♪"}</p>}
            <p className="muted small">
              {song.synced ? "Synced lyrics" : `Auto-scroll, ${state.paceSec}s a line`} ·{" "}
              {song.source === "lrclib" ? "lyrics from LRCLIB" : "your pasted lyrics"}
              {song.album ? ` · ${song.album}` : ""}
            </p>
          </div>
          <div className="row">
            {!state.playing ? (
              <button type="button" className="primary" onClick={() => mentra.send("play", {})}>
                ▶ Start
              </button>
            ) : (
              <button type="button" className="primary" onClick={() => mentra.send("pause", {})}>
                ⏸ Pause
              </button>
            )}
            <button type="button" onClick={() => mentra.send("restart", {})}>
              ↺ Restart
            </button>
            <button type="button" onClick={() => mentra.send("prev-line", {})}>
              ‹ Line
            </button>
            <button type="button" onClick={() => mentra.send("next-line", {})}>
              Line ›
            </button>
          </div>
          <p className="muted small">
            Tap Start as the music starts. Turn your Galaxy Watch bezel
            to nudge a line forward or back if it drifts. Watch button:
            tap = play/pause, long press = restart from the top.
          </p>
          <div className="row">
            <span className="muted small">
              Timing offset: {state.offsetSec > 0 ? "+" : ""}
              {state.offsetSec.toFixed(1)}s
              {state.offsetSec > 0 ? " (lyrics earlier)" : state.offsetSec < 0 ? " (lyrics later)" : ""}
            </span>
            <button type="button" onClick={() => mentra.send("nudge-offset", {deltaSec: -0.5})}>
              −0.5s
            </button>
            <button type="button" onClick={() => mentra.send("nudge-offset", {deltaSec: 0.5})}>
              +0.5s
            </button>
          </div>
          {!song.synced && (
            <label>
              Auto-scroll pace
              <select
                value={state.paceSec}
                onChange={(e) => mentra.send("set-pace", {paceSec: Number(e.target.value)})}
              >
                <option value={2}>2 seconds a line</option>
                <option value={3}>3 seconds a line</option>
                <option value={4}>4 seconds a line (default)</option>
                <option value={5}>5 seconds a line</option>
                <option value={6}>6 seconds a line</option>
                <option value={8}>8 seconds a line</option>
              </select>
            </label>
          )}
        </section>
      )}

      <section>
        <h2>Find a song</h2>
        <label>
          Song
          <input
            type="text"
            placeholder="e.g. Take On Me"
            value={songInput}
            onChange={(e) => setSongInput(e.target.value)}
          />
        </label>
        <label>
          Artist
          <input
            type="text"
            placeholder="e.g. a-ha"
            value={artistInput}
            onChange={(e) => setArtistInput(e.target.value)}
          />
        </label>
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={state.searching || (!songInput.trim() && !artistInput.trim())}
            onClick={doSearch}
          >
            {state.searching ? "Searching…" : "Search lyrics"}
          </button>
        </div>
        {state.results.map((r) => (
          <div key={r.id} className="card">
            <p className="card-title">
              {r.trackName} — {r.artistName}
            </p>
            <p className="muted small">
              {r.albumName ? `${r.albumName} · ` : ""}
              {r.durationSec > 0 ? `${formatTime(r.durationSec)} · ` : ""}
              {r.instrumental ? "instrumental" : r.synced ? "synced lyrics ✓" : "plain lyrics"}
            </p>
            <div className="row">
              <button
                type="button"
                disabled={state.loadingSong}
                onClick={() => mentra.send("load-result", {id: r.id})}
              >
                {state.loadingSong ? "Loading…" : "Load this song"}
              </button>
            </div>
          </div>
        ))}
      </section>

      {state.recents.length > 0 && (
        <section>
          <h2>Recent songs</h2>
          <p className="muted small">
            Kept in memory only — each recent auto-deletes 10 minutes
            after you loaded it. The song you are singing is not
            affected.
          </p>
          {state.recents.map((r) => (
            <div key={r.id} className="card">
              <p className="card-title">
                {r.title} — {r.artist}
              </p>
              <div className="row">
                <button
                  type="button"
                  disabled={state.loadingSong}
                  onClick={() => mentra.send("load-result", {id: r.id})}
                >
                  Load again
                </button>
              </div>
            </div>
          ))}
          <div className="row">
            <button type="button" className="danger" onClick={() => mentra.send("clear-recents", {})}>
              Clear recents
            </button>
          </div>
        </section>
      )}

      <section>
        <h2>Paste your own lyrics</h2>
        <label>
          Title
          <input
            type="text"
            placeholder="Song title"
            value={pasteTitle}
            onChange={(e) => setPasteTitle(e.target.value)}
          />
        </label>
        <label>
          Lyrics, one line per row
          <textarea
            rows={8}
            placeholder={"First line\nSecond line\n…"}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
        </label>
        <div className="row">
          <button
            type="button"
            disabled={!pasteText.trim()}
            onClick={() => mentra.send("load-pasted", {title: pasteTitle, text: pasteText})}
          >
            Load pasted lyrics
          </button>
        </div>
        <p className="muted small">
          Pasted lyrics auto-scroll at the pace above — bezel to nudge.
        </p>
      </section>

      <p className="muted small">
        Lyrics come from LRCLIB (lrclib.net), a free community lyrics
        database, fetched when you search — nothing is bundled in the
        app. Search results and recent songs are memory-only and
        auto-delete after 10 minutes; only your pace setting is saved. Timing depends on the version the lyrics were synced to,
        so use the offset or bezel if a line drifts.
      </p>
      <p className="muted small">
        Last glasses input:{" "}
        {state.lastInput
          ? `${state.lastInput} at ${new Date(state.lastInputAt ?? 0).toLocaleTimeString("en-GB")}`
          : "none yet"}
      </p>
      <p className="muted small">
        Last watch command:{" "}
        {state.lastWatchCommand
          ? `${state.lastWatchCommand} at ${new Date(state.lastWatchAt ?? 0).toLocaleTimeString("en-GB")} · ${state.watchCount} received · ${state.watchNote}`
          : "none yet — turn the watch bezel, or tap / long-press the watch button"}
        {state.hasNotificationPermission
          ? ""
          : " · notifications not allowed yet — allow them for Karaoke Lens in Mentra/Android settings, or watch commands can't reach it"}
      </p>
    </div>
  )
}
