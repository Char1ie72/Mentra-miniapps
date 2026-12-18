/**
 * Conversation Summary — background JSContext entry point.
 *
 * Owns all glasses logic: transcription subscription, lens rendering,
 * local storage, and the Gemini summary request. The phone UI only sends
 * commands and renders the state pushed back over the channel bus.
 *
 * Privacy (v0.3.0 heard words; v0.3.1 summary cards): heard words
 * and summary cards live only in background memory during
 * the session — never persisted, and never pruned mid-session, however
 * long the conversation, so the summary can cover all of it. When the
 * conversation ends (End & summarise) the transcript is sent to
 * Google's Gemini API using the user's own API key (entered in the
 * phone UI, stored in session.storage, never bundled with the app),
 * then auto-deleted after the retention setting (default 10 minutes;
 * 2 minutes; 0 = don't keep, deleted right after the summary is made,
 * or on ending without one). An interim summary (watch long press)
 * never deletes the heard words. Summary cards (final and interim)
 * are memory-only too and auto-delete on the same retention setting,
 * rolling from when each summary is made (10/2 minutes; Don't keep
 * gives a ~2-minute viewing window to read/copy/share first). Any
 * transcript or summary an old version saved is purged on load and
 * never restored. Starting a new session clears the old transcript
 * and summary cards.
 *
 * Galaxy Watch bezel paging (v0.2.0): the G1 Bezel phone companion posts
 * silent notifications titled G1_SCROLL_DOWN / G1_SCROLL_UP (and
 * G1_SCROLL_TOP) when Charlie turns the watch bezel. This miniapp reads
 * phone notifications only to match those command titles — other
 * notifications are ignored, never stored, never shown, never sent
 * anywhere. A bezel turn pages the summary currently on the lens; with
 * no summary showing it does nothing but update the phone-UI diagnostic.
 *
 * Galaxy Watch button (v0.2.1): the same companion posts G1_TOGGLE on a
 * watch button tap (start / pause / resume — pausing keeps the
 * transcript and does NOT end or summarise the conversation) and G1_AI
 * on a long press (summarise so far: an interim summary on the lens
 * while listening continues). Only the open miniapp receives them;
 * deduped and debounced like bezel paging. The lens never shows the
 * transcript or control instructions — status and summaries only.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {
  AppState,
  AppStatus,
  Channels,
  TranscriptLine,
} from "../shared/channels"

const DEFAULT_MODEL = "gemini-3.5-flash-lite"
const NEXT_GESTURES = new Set(["swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
// double_tap is Mentra's host screen-off gesture on the G1 and cannot be
// overridden via this SDK, so it is recorded in the diagnostic but unused.
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])
/** Bezel command notifications are debounced so one turn can't skip pages. */
const BEZEL_DEBOUNCE_MS = 250
/** Heard words auto-delete this many minutes after the conversation
 *  ends (never mid-session). 0 = don't keep. */
const DEFAULT_RETENTION_MIN = 10
const ALLOWED_RETENTION_MIN = [10, 2, 0]
/** Don't keep: a summary still gets this long to read/copy/share. */
const DONT_KEEP_SUMMARY_VIEW_MIN = 2
const STORAGE_KEYS = {
  apiKey: "geminiApiKey",
  model: "geminiModel",
  transcriptRetentionMin: "transcriptRetentionMin",
  // Legacy key from versions that persisted the transcript. Only ever
  // overwritten with "" now, to purge anything an old version saved.
  legacyTranscript: "lastTranscript",
  // Legacy key from versions that persisted the summary. Only ever
  // overwritten with "" now: summary cards are memory-only.
  legacySummary: "lastSummary",
} as const

const SUMMARY_PROMPT = `You are summarising a conversation transcript captured by smart glasses.
The transcript may contain recognition errors; infer sensibly and do not invent facts.
Write in British English, plain text only (no markdown headings or bold), in exactly this shape:

Overview
<2-4 sentences: what the conversation was about and how it ended>

Key points
- <point>
- <point>

Decisions
- <decision, or "None recorded">

Action items
- <who does what, with any date mentioned, or "None recorded">

Names and dates
- <name or date mentioned and why it matters, or "None recorded">

Keep it concise enough to read on a small glasses display. Transcript follows.

`

/** Wrap text to a fixed character width for the lens. */
function wrapText(text: string, width: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split("\n")) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      out.push("")
      continue
    }
    let line = ""
    for (const word of words) {
      if (line.length === 0) {
        line = word
      } else if (line.length + 1 + word.length <= width) {
        line += " " + word
      } else {
        out.push(line)
        line = word
      }
      // Very long single words: hard-split so nothing is clipped away.
      while (line.length > width) {
        out.push(line.slice(0, width))
        line = line.slice(width)
      }
    }
    if (line) out.push(line)
  }
  return out
}

function paginate(text: string, width: number, linesPerPage: number): string[] {
  const lines = wrapText(text, width)
  const pages: string[] = []
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage).join("\n"))
  }
  return pages.length > 0 ? pages : [""]
}

type BezelCommand = "next" | "prev" | "top"

/**
 * Match a bezel command in a notification, exactly as proven by the
 * Watch Scroll Test miniapp: case-insensitive, title + content.
 *   G1_SCROLL_DOWN / G1 NEXT -> next page
 *   G1_SCROLL_UP   / G1 PREV -> previous page
 *   G1_SCROLL_TOP            -> first page
 * Anything else is not a command and is ignored entirely.
 */
function matchBezelCommand(title: string, content: string): BezelCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

type WatchCommand = "G1_TOGGLE" | "G1_AI"

/**
 * Match a watch button command in a notification (same title + content,
 * case-insensitive matching as bezel paging):
 *   G1_TOGGLE -> watch button tap (start / pause / resume)
 *   G1_AI     -> watch button long press (summarise so far)
 * Only the open miniapp receives these. Anything else is ignored.
 */
function matchWatchCommand(title: string, content: string): WatchCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_TOGGLE")) return "G1_TOGGLE"
  if (haystack.includes("G1_AI")) return "G1_AI"
  return null
}

registerMiniapp(async (session) => {
  // The session's UI bus is untyped by default; bind it to our registry.
  const ui = session.ui as unknown as UIModule<Channels>
  let status: AppStatus = "idle"
  let lines: TranscriptLine[] = []
  let interim = ""
  let summary = ""
  let interimSummary = ""
  let interimPages: string[] = []
  let showingInterim = false
  let interimBusy = false
  let interimTimer: ReturnType<typeof setTimeout> | null = null
  let error = ""
  let apiKey = ""
  let model = DEFAULT_MODEL
  let transcriptRetentionMin = DEFAULT_RETENTION_MIN
  /** Auto-delete timer for an ended transcript; null while live. */
  let transcriptDeleteTimer: ReturnType<typeof setTimeout> | null = null
  let transcriptDeleteAt: number | null = null
  /** When the current transcript's session ended, or null while live.
   *  Retention is measured from here. */
  let transcriptEndedAt: number | null = null
  /** Bumped whenever the transcript is cleared/replaced, so a pending
   *  deletion timer can never delete a newer session's words. */
  let transcriptGeneration = 0
  /** Summary-card auto-delete (same retention setting as heard words,
   *  rolling from when each card was made; Don't keep = 2-min view). */
  let summaryCreatedAt: number | null = null
  let summaryDeleteTimer: ReturnType<typeof setTimeout> | null = null
  let summaryDeleteAt: number | null = null
  let interimSummaryCreatedAt: number | null = null
  let interimSummaryDeleteTimer: ReturnType<typeof setTimeout> | null = null
  let interimSummaryDeleteAt: number | null = null
  let startedAt: number | null = null
  let page = 0
  let summaryPages: string[] = []
  let unsubscribeTranscription: (() => void) | null = null
  let lastLensRenderAt = 0
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastBezelCommand: BezelCommand | null = null
  let lastBezelAt: number | null = null
  let bezelCount = 0
  let bezelNote = ""
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  /** Brief lens state message after a watch command, then status returns. */
  let lensFlash = ""
  let lensFlashTimer: ReturnType<typeof setTimeout> | null = null
  const seenNotificationIds = new Set<string>()
  let lastBezelCommandAt = 0
  let lastWatchCommandAt = 0

  // ---- state push -------------------------------------------------------

  function snapshot(): AppState {
    return {
      status,
      lines,
      interim,
      summary,
      interimSummary,
      error,
      hasKey: apiKey.length > 0,
      model,
      transcriptRetentionMin,
      transcriptDeleteAt,
      summaryDeleteAt,
      interimSummaryDeleteAt,
      startedAt,
      page,
      pageCount: Math.max(summaryPages.length, 1),
      lastInput,
      lastInputAt,
      lastBezelCommand,
      lastBezelAt,
      bezelCount,
      bezelNote,
      lastWatchCommand,
      lastWatchAt,
      watchCount,
      watchNote,
      hasNotificationPermission: session.phone.notifications.hasPermission,
    }
  }

  function pushState(): void {
    ui.send("state", snapshot())
  }

  // ---- lens rendering ---------------------------------------------------

  function canvas(): {w: number; h: number} {
    const d = session.capabilities?.display
    return {w: d?.width ?? 576, h: d?.height ?? 288}
  }

  function renderLens(title: string, body: string): void {
    const {w, h} = canvas()
    const titleH = Math.round(h * 0.18)
    void session.display.render([
      {
        type: "text",
        id: "title",
        box: {x: 0, y: 0, w, h: titleH},
        text: title,
      },
      {
        type: "text",
        id: "body",
        box: {x: 0, y: titleH, w, h: h - titleH},
        text: body,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function renderStatusLens(): void {
    // Lens shows status and summaries only — never the transcript,
    // never control instructions.
    if (lensFlash) {
      renderLens("Conversation Summary", lensFlash)
    } else if (showingInterim && interimPages.length > 0) {
      renderLens(
        `Interim summary ${page + 1}/${interimPages.length}`,
        interimPages[page] ?? "",
      )
    } else if (status === "listening") {
      renderLens(`● Listening (${lines.length} lines)`, "Listening…")
    } else if (status === "paused") {
      renderLens("○ Paused", `${lines.length} lines kept`)
    } else if (status === "summarising") {
      renderLens("Summarising…", "Sending transcript to Gemini.")
    } else if (status === "done" && summaryPages.length > 0) {
      renderLens(
        `Summary ${page + 1}/${summaryPages.length}`,
        summaryPages[page] ?? "",
      )
    } else if (status === "error") {
      renderLens("Something went wrong", error || "See the phone app.")
    } else {
      renderLens("Conversation Summary", apiKey ? "Ready" : "No Gemini key yet")
    }
  }

  /** Show a brief state message on the lens (watch command feedback),
   *  then return to the normal status/summary display. */
  function showLensFlash(text: string): void {
    lensFlash = text
    if (lensFlashTimer !== null) clearTimeout(lensFlashTimer)
    lensFlashTimer = setTimeout(() => {
      lensFlashTimer = null
      lensFlash = ""
      renderStatusLens()
    }, 2500)
    renderStatusLens()
  }

  function clearLensFlash(): void {
    if (lensFlashTimer !== null) clearTimeout(lensFlashTimer)
    lensFlashTimer = null
    lensFlash = ""
  }

  /** Take the interim summary off the lens (its text stays in the
   *  phone UI); listening/paused status shows again. */
  function hideInterim(): void {
    showingInterim = false
    if (interimTimer !== null) clearTimeout(interimTimer)
    interimTimer = null
  }

  /** Throttle interim-caption lens updates so we don't flood the display. */
  function renderStatusLensThrottled(): void {
    const now = Date.now()
    if (now - lastLensRenderAt < 600) return
    lastLensRenderAt = now
    renderStatusLens()
  }

  // ---- persistence ------------------------------------------------------

  /** Heard words and summary cards are memory-only. The legacy keys
   *  an old version used for them are overwritten empty on every
   *  write, so nothing saved by an old version survives. */
  async function purgeLegacySaved(): Promise<void> {
    try {
      await session.storage.setMultiple({
        [STORAGE_KEYS.legacyTranscript]: "",
        [STORAGE_KEYS.legacySummary]: "",
      })
    } catch {
      // Storage is best-effort; the in-memory state still works.
    }
  }

  function effectiveSummaryRetentionMin(): number {
    return transcriptRetentionMin === 0
      ? DONT_KEEP_SUMMARY_VIEW_MIN
      : transcriptRetentionMin
  }

  function cancelSummaryDeletion(): void {
    if (summaryDeleteTimer !== null) clearTimeout(summaryDeleteTimer)
    summaryDeleteTimer = null
    summaryDeleteAt = null
  }

  function cancelInterimSummaryDeletion(): void {
    if (interimSummaryDeleteTimer !== null) {
      clearTimeout(interimSummaryDeleteTimer)
    }
    interimSummaryDeleteTimer = null
    interimSummaryDeleteAt = null
  }

  /** Delete the final summary card now (heard words untouched). */
  function clearSummaryCard(): void {
    cancelSummaryDeletion()
    summaryCreatedAt = null
    summary = ""
    summaryPages = []
    if (status === "done") {
      status = "idle"
      page = 0
    }
    pushState()
    renderStatusLens()
  }

  /** Delete the interim summary card now (session untouched). */
  function clearInterimSummaryCard(): void {
    cancelInterimSummaryDeletion()
    interimSummaryCreatedAt = null
    interimSummary = ""
    interimPages = []
    hideInterim()
    pushState()
    renderStatusLens()
  }

  /** Arm the final summary's rolling auto-delete from its creation. */
  function scheduleSummaryDeletion(): void {
    cancelSummaryDeletion()
    if (!summary || summaryCreatedAt === null) return
    const deleteAt =
      summaryCreatedAt + effectiveSummaryRetentionMin() * 60_000
    const remaining = deleteAt - Date.now()
    if (remaining <= 0) {
      clearSummaryCard()
      return
    }
    summaryDeleteAt = deleteAt
    const createdAt = summaryCreatedAt
    summaryDeleteTimer = setTimeout(() => {
      summaryDeleteTimer = null
      summaryDeleteAt = null
      // Never delete a newer summary card.
      if (createdAt !== summaryCreatedAt) return
      clearSummaryCard()
    }, remaining)
  }

  /** Arm the interim summary's rolling auto-delete from its creation. */
  function scheduleInterimSummaryDeletion(): void {
    cancelInterimSummaryDeletion()
    if (!interimSummary || interimSummaryCreatedAt === null) return
    const deleteAt =
      interimSummaryCreatedAt + effectiveSummaryRetentionMin() * 60_000
    const remaining = deleteAt - Date.now()
    if (remaining <= 0) {
      clearInterimSummaryCard()
      return
    }
    interimSummaryDeleteAt = deleteAt
    const createdAt = interimSummaryCreatedAt
    interimSummaryDeleteTimer = setTimeout(() => {
      interimSummaryDeleteTimer = null
      interimSummaryDeleteAt = null
      if (createdAt !== interimSummaryCreatedAt) return
      clearInterimSummaryCard()
    }, remaining)
  }

  /** Retention setting changed: re-apply it to existing summary cards
   *  (measured from when each was made, so shortening can delete
   *  straight away — the user just chose the shorter setting). */
  function applyRetentionToSummaryCards(): void {
    scheduleSummaryDeletion()
    scheduleInterimSummaryDeletion()
  }

  function cancelTranscriptDeletion(): void {
    if (transcriptDeleteTimer !== null) clearTimeout(transcriptDeleteTimer)
    transcriptDeleteTimer = null
    transcriptDeleteAt = null
  }

  /** Clear heard words now. Summary/interim summary are kept, and a
   *  live session keeps listening (new words accumulate from empty). */
  function clearTranscript(): void {
    cancelTranscriptDeletion()
    transcriptGeneration += 1
    transcriptEndedAt = null
    lines = []
    interim = ""
    pushState()
    renderStatusLens()
  }

  function armTranscriptDeletion(delayMs: number, deleteAt: number): void {
    cancelTranscriptDeletion()
    transcriptDeleteAt = deleteAt
    const generation = transcriptGeneration
    transcriptDeleteTimer = setTimeout(() => {
      transcriptDeleteTimer = null
      transcriptDeleteAt = null
      // Never delete a newer session's words, and never mid-session.
      if (generation !== transcriptGeneration) return
      if (status === "listening" || status === "paused" || status === "summarising") return
      clearTranscript()
    }, delayMs)
  }

  /**
   * The conversation has ended: start the auto-delete clock. This is
   * the only place deletion is scheduled, so a long session is never
   * pruned while it is still going (pausing and interim summaries do
   * not end it). Retention 0 deletes straight away — after the summary
   * has been generated, or on ending without one.
   */
  function scheduleTranscriptDeletion(): void {
    transcriptEndedAt = Date.now()
    if (transcriptRetentionMin === 0) {
      clearTranscript()
      return
    }
    const deleteAt = transcriptEndedAt + transcriptRetentionMin * 60_000
    armTranscriptDeletion(deleteAt - Date.now(), deleteAt)
  }

  /** Retention setting changed: re-apply it to an already-ended
   *  transcript (measured from when it ended, so shortening can delete
   *  straight away). A live session is never pruned by a settings save. */
  function applyRetentionToEndedTranscript(): void {
    if (transcriptEndedAt === null) return
    if (transcriptRetentionMin === 0) {
      clearTranscript()
      return
    }
    const deleteAt = transcriptEndedAt + transcriptRetentionMin * 60_000
    const remaining = deleteAt - Date.now()
    if (remaining <= 0) {
      clearTranscript()
      return
    }
    armTranscriptDeletion(remaining, deleteAt)
  }

  async function hydrate(): Promise<void> {
    try {
      const stored = await session.storage.getAll()
      apiKey = stored[STORAGE_KEYS.apiKey] ?? ""
      model = stored[STORAGE_KEYS.model] || DEFAULT_MODEL
      const storedRetention = Number(stored[STORAGE_KEYS.transcriptRetentionMin])
      if (ALLOWED_RETENTION_MIN.includes(storedRetention)) {
        transcriptRetentionMin = storedRetention
      }
      // No transcript or summary is restored — heard words and
      // summary cards are memory-only now. Settings/key still load.
    } catch {
      // First run / unreadable storage: start clean.
    }
    lines = []
    // Purge any transcript/summary an old version saved.
    void purgeLegacySaved()
    pushState()
    renderStatusLens()
  }

  // ---- listening --------------------------------------------------------

  function subscribeTranscription(): void {
    unsubscribeTranscription = session.transcription.on((data) => {
      const text = data.text.trim()
      if (!text) return
      if (data.isFinal) {
        const last = lines[lines.length - 1]
        // Guard against the same final line being delivered twice.
        if (!last || last.text !== text) {
          lines.push({at: Date.now(), text, language: data.language})
        }
        interim = ""
        pushState()
        renderStatusLens()
      } else {
        interim = text
        pushState()
        renderStatusLensThrottled()
      }
    })
  }

  /** Start a fresh conversation. Only from an explicit phone/watch
   *  action — listening never starts or resumes by itself. */
  function startListening(): void {
    if (status === "listening" || status === "summarising" || status === "paused") return
    // A new session clears the old transcript (and its deletion timer,
    // so it can never fire into this session).
    cancelTranscriptDeletion()
    transcriptGeneration += 1
    transcriptEndedAt = null
    lines = []
    interim = ""
    cancelSummaryDeletion()
    summaryCreatedAt = null
    summary = ""
    summaryPages = []
    cancelInterimSummaryDeletion()
    interimSummaryCreatedAt = null
    interimSummary = ""
    interimPages = []
    hideInterim()
    page = 0
    error = ""
    startedAt = Date.now()
    status = "listening"
    void purgeLegacySaved()
    subscribeTranscription()
    pushState()
    renderStatusLens()
  }

  /**
   * Pause (watch button tap): stop hearing, keep the transcript.
   * Deliberately does NOT end or summarise — an accidental tap cannot
   * finish a long recording. Resume continues the same conversation.
   */
  function pauseListening(): void {
    if (status !== "listening") return
    stopTranscription()
    hideInterim()
    status = "paused"
    // Pausing does not end the conversation: the transcript stays in
    // memory only, and no auto-delete clock starts.
    pushState()
    renderStatusLens()
  }

  function resumeListening(): void {
    if (status !== "paused") return
    error = ""
    hideInterim()
    status = "listening"
    subscribeTranscription()
    pushState()
    renderStatusLens()
  }

  function stopTranscription(): void {
    if (unsubscribeTranscription) {
      unsubscribeTranscription()
      unsubscribeTranscription = null
    }
    interim = ""
  }

  // ---- Gemini summary ---------------------------------------------------

  /**
   * Summarise with Gemini. Final (phone End & summarise): stops
   * listening and the summary replaces the conversation. Interim
   * (watch long press, G1_AI): summarises so far WITHOUT destroying
   * the session — listening/paused continues, the interim summary
   * shows paged on the lens for a while (bezel pages it), then the
   * status indicator returns. One Gemini request either way.
   */
  async function summarise(interimOnly = false): Promise<void> {
    if (status === "summarising" || interimBusy) return
    if (!interimOnly) {
      // Ending: stop hearing. Any pending auto-delete from a previous
      // end is held while this attempt runs, then re-armed from the
      // conclusion below. Interim summaries never touch deletion.
      cancelTranscriptDeletion()
      stopTranscription()
      hideInterim()
    }

    if (lines.length === 0) {
      if (interimOnly) {
        showLensFlash("Nothing to summarise yet")
        return
      }
      status = "error"
      error = "Nothing was transcribed, so there is nothing to summarise. Check the glasses microphone and try again."
      scheduleTranscriptDeletion()
      pushState()
      renderStatusLens()
      return
    }
    if (!apiKey) {
      if (interimOnly) {
        // Keep listening/paused exactly as it was.
        showLensFlash("No Gemini key yet")
        return
      }
      status = "error"
      error =
        transcriptRetentionMin === 0
          ? "No Gemini API key saved yet. Paste your free key in Settings below, then start a new conversation — heard words were cleared on ending (Don't keep)."
          : "No Gemini API key saved yet. Paste your free key in Settings below, then tap Summarise again before the heard words auto-delete."
      scheduleTranscriptDeletion()
      pushState()
      renderStatusLens()
      return
    }

    if (interimOnly) {
      interimBusy = true
      showLensFlash("Summarising so far…")
    } else {
      status = "summarising"
    }
    error = ""
    pushState()
    if (!interimOnly) renderStatusLens()

    const transcriptText = lines
      .map((l) => `[${new Date(l.at).toLocaleTimeString("en-GB")}] ${l.text}`)
      .join("\n")

    try {
      const url =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent"
      const request = fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{parts: [{text: SUMMARY_PROMPT + transcriptText}]}],
          generationConfig: {temperature: 0.3, maxOutputTokens: 1024},
        }),
      })
      // The background JSContext may not support AbortController reliably,
      // so race the request against a plain timer instead.
      const response = await Promise.race([
        request,
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error("timeout")), 60_000),
        ),
      ])

      const bodyText = await response.text()
      if (!response.ok) {
        throw new Error(geminiErrorMessage(response.status, bodyText))
      }

      const parsed: unknown = JSON.parse(bodyText)
      const text = extractGeminiText(parsed)
      if (!text) {
        throw new Error("Gemini replied without any summary text. Try Summarise again.")
      }

      if (interimOnly) {
        interimSummary = text.trim()
        interimSummaryCreatedAt = Date.now()
        scheduleInterimSummaryDeletion()
        interimPages = paginate(interimSummary, 38, 6)
        page = 0
        showingInterim = true
        clearLensFlash()
        // Interim summary stays up to read/page, then status returns.
        if (interimTimer !== null) clearTimeout(interimTimer)
        interimTimer = setTimeout(() => {
          interimTimer = null
          showingInterim = false
          pushState()
          renderStatusLens()
        }, 90_000)
      } else {
        summary = text.trim()
        summaryCreatedAt = Date.now()
        scheduleSummaryDeletion()
        summaryPages = paginate(summary, 38, 6)
        page = 0
        status = "done"
        await purgeLegacySaved()
        // Summary made: start the heard-words auto-delete clock
        // (retention 0 deletes them right now; the summary card gets
        // its 2-minute viewing window, armed just above).
        scheduleTranscriptDeletion()
      }
    } catch (err) {
      const message =
        err instanceof Error && err.message === "timeout"
          ? "Gemini took too long to reply."
          : err instanceof Error
            ? err.message
            : "Could not reach Gemini. Check the phone's internet connection."
      if (interimOnly) {
        error = `${message} The conversation is kept — try again.`
        // Session untouched; phone UI shows the error detail.
        showLensFlash("Summary failed — see phone")
      } else {
        // Ended without a summary: the auto-delete clock still starts
        // (retention 0 clears the heard words straight away).
        error =
          transcriptRetentionMin === 0
            ? `${message} Heard words were cleared on ending (Don't keep), so start a new conversation to try again.`
            : `${message} Tap Summarise again before the heard words auto-delete.`
        status = "error"
        scheduleTranscriptDeletion()
      }
    }
    interimBusy = false
    pushState()
    renderStatusLens()
  }

  function geminiErrorMessage(httpStatus: number, bodyText: string): string {
    let detail = ""
    try {
      const parsed = JSON.parse(bodyText) as {
        error?: {message?: string; status?: string}
      }
      detail = parsed.error?.message ?? ""
    } catch {
      detail = bodyText.slice(0, 200)
    }
    if (httpStatus === 429) {
      return "Gemini free-tier limit reached for now (rate limit). Wait a minute and try again."
    }
    if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403) {
      return `Gemini rejected the request (${httpStatus}). Check your API key in Settings is correct and complete. ${detail}`.trim()
    }
    if (httpStatus === 404) {
      return `Gemini could not find the model "${model}" (404). Check the model name in Settings — ${DEFAULT_MODEL} is the free default.`
    }
    return `Gemini error ${httpStatus}. ${detail}`.trim()
  }

  function extractGeminiText(parsed: unknown): string {
    if (typeof parsed !== "object" || parsed === null) return ""
    const candidates = (parsed as {candidates?: unknown}).candidates
    if (!Array.isArray(candidates) || candidates.length === 0) return ""
    const content = (candidates[0] as {content?: {parts?: unknown}})?.content
    const parts = content?.parts
    if (!Array.isArray(parts)) return ""
    return parts
      .map((p) =>
        typeof p === "object" && p !== null && typeof (p as {text?: unknown}).text === "string"
          ? ((p as {text: string}).text)
          : "",
      )
      .join("")
  }

  // ---- paging -----------------------------------------------------------

  function setPage(next: number): void {
    const pages = showingInterim ? interimPages : summaryPages
    if (pages.length === 0) return
    page = Math.min(Math.max(next, 0), pages.length - 1)
    pushState()
    renderStatusLens()
  }

  // ---- Galaxy Watch bezel paging ----------------------------------------
  // Chain (proven end to end 2026-12-17): watch bezel -> G1 Bezel watch
  // app -> G1 Bezel phone companion posts a silent notification titled
  // G1_SCROLL_DOWN / G1_SCROLL_UP -> here. Identical notificationIds are
  // deduped and commands debounced by 250ms, as in Watch Scroll Test.
  // A bezel turn only pages a summary that is actually on the lens; with
  // no summary showing it changes nothing on the lens and just updates
  // the phone-UI diagnostic, so the first test still proves the chain.


  // ---- Galaxy Watch button: tap = start/pause, long press = AI -------
  // G1_TOGGLE never ends the conversation: listening -> paused (kept),
  // paused -> resume, otherwise start fresh. G1_AI summarises so far
  // (interim, session kept) while listening/paused; with a finished
  // transcript it summarises that; with nothing heard it starts
  // listening and says so on the lens.

  function toggleListening(): string {
    if (status === "listening") {
      pauseListening()
      showLensFlash("○ Paused")
      return "paused (kept, not ended)"
    }
    if (status === "paused") {
      resumeListening()
      showLensFlash(apiKey ? "● Listening" : "No Gemini key yet")
      return "resumed listening"
    }
    if (status === "summarising") {
      showLensFlash("Summarising…")
      return "already summarising"
    }
    startListening()
    showLensFlash(apiKey ? "● Listening" : "No Gemini key yet")
    return "started listening"
  }

  function aiNow(): string {
    if (status === "summarising" || interimBusy) {
      showLensFlash("Summarising…")
      return "already summarising"
    }
    if (status === "listening" || status === "paused") {
      if (!apiKey) {
        showLensFlash("No Gemini key yet")
        return "no Gemini key"
      }
      if (lines.length === 0) {
        showLensFlash("Nothing to summarise yet")
        return "nothing to summarise yet"
      }
      void summarise(true)
      return "interim summary (session kept)"
    }
    if (lines.length > 0) {
      if (!apiKey) {
        showLensFlash("No Gemini key yet")
        return "no Gemini key"
      }
      void summarise()
      return "summarise now"
    }
    startListening()
    showLensFlash(apiKey ? "● Listening\nNothing to summarise yet" : "No Gemini key yet")
    return "started listening — nothing to summarise yet"
  }

  function applyWatchCommand(command: WatchCommand): void {
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    watchNote = command === "G1_TOGGLE" ? toggleListening() : aiNow()
    pushState()
  }

  function applyBezelCommand(command: BezelCommand): void {
    bezelCount += 1
    lastBezelCommand = command
    lastBezelAt = Date.now()
    const pages = showingInterim ? interimPages : summaryPages
    if ((!showingInterim && status !== "done") || pages.length === 0) {
      bezelNote =
        status === "error" ? "summary hidden by error" : "no summary on lens"
      pushState()
      return
    }
    const target =
      command === "next" ? page + 1 : command === "prev" ? page - 1 : 0
    setPage(target)
    bezelNote = `page ${page + 1}/${pages.length}`
    pushState()
  }

  session.phone.notifications.on((data) => {
    const title = data.title ?? ""
    const content = data.content ?? ""
    const watchCommand = matchWatchCommand(title, content)
    const command = watchCommand ? null : matchBezelCommand(title, content)
    if (!watchCommand && !command) return // not ours: ignore, store nothing
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) {
      return // duplicate delivery of the same command
    }
    if (data.notificationId) {
      // Cap the dedupe set; old ids will not be redelivered.
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (watchCommand) {
      // Same ~250ms debounce as bezel paging, on its own clock so a
      // bezel turn just before a button press cannot swallow the press.
      if (now - lastWatchCommandAt < BEZEL_DEBOUNCE_MS) return
      lastWatchCommandAt = now
      applyWatchCommand(watchCommand)
    } else if (command) {
      if (now - lastBezelCommandAt < BEZEL_DEBOUNCE_MS) return
      lastBezelCommandAt = now
      applyBezelCommand(command)
    }
  })

  // ---- glasses input ----------------------------------------------------
  // Temple touchpads only on the G1, and Mentra may not deliver these
  // at all — kept harmless and mirroring the watch button: single tap
  // start/pause/resume (never ends the conversation), long press
  // summarise so far, swipes page the summary.
  // Subscribe unfiltered; unknown kinds still show in the phone-UI
  // diagnostic so we can see exactly what Mentra delivers.

  function recordInput(kind: string): void {
    lastInput = kind
    lastInputAt = Date.now()
  }

  function shortPressAction(): void {
    if (status === "listening" || status === "paused") {
      toggleListening()
    } else if (status === "done" && page < summaryPages.length - 1) {
      setPage(page + 1)
    } else if (status !== "summarising") {
      startListening()
    }
  }

  function longPressAction(): void {
    aiNow()
  }

  session.input.onTouch((data) => {
    recordInput(data.kind)
    if (data.kind === "single_tap") {
      shortPressAction()
    } else if (data.kind === "long_press") {
      longPressAction()
    } else if (NEXT_GESTURES.has(data.kind)) {
      if (status === "done" || showingInterim) setPage(page + 1)
      else pushState()
    } else if (PREV_GESTURES.has(data.kind)) {
      if (status === "done" || showingInterim) setPage(page - 1)
      else pushState()
    } else {
      pushState() // surface the unknown kind in the diagnostic line
    }
  })

  // Kept for glasses that do have a physical button.
  session.input.onButtonPress((data) => {
    recordInput(data.pressType === "long" ? "button_long" : "button_short")
    if (data.pressType === "long") longPressAction()
    else shortPressAction()
  })

  // ---- phone UI commands ------------------------------------------------

  ui.onOpen(() => {
    pushState()
  })
  ui.on("request-state", () => pushState())
  ui.on("start-listening", () => {
    if (status === "paused") resumeListening()
    else startListening()
  })
  ui.on("stop-and-summarise", () => void summarise())
  ui.on("summarise-again", () => void summarise())
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))

  ui.on("save-settings", ({apiKey: newKey, model: newModel, transcriptRetentionMin: newRetention}) => {
    // An empty key field means "keep the stored key" so reopening Settings
    // and only changing the model never wipes the key.
    if (newKey.trim()) apiKey = newKey.trim()
    model = newModel.trim() || DEFAULT_MODEL
    if (ALLOWED_RETENTION_MIN.includes(newRetention)) {
      transcriptRetentionMin = newRetention
    }
    void session.storage
      .setMultiple({
        [STORAGE_KEYS.apiKey]: apiKey,
        [STORAGE_KEYS.model]: model,
        [STORAGE_KEYS.transcriptRetentionMin]: String(transcriptRetentionMin),
        [STORAGE_KEYS.legacyTranscript]: "",
        [STORAGE_KEYS.legacySummary]: "",
      })
      .catch(() => undefined)
    // Applies only to an already-ended transcript; a live session's
    // heard words are never pruned by saving settings.
    applyRetentionToEndedTranscript()
    applyRetentionToSummaryCards()
    if (status === "error" && apiKey) {
      status = summary ? "done" : "idle"
      error = ""
    } else if (apiKey && error.startsWith("No Gemini")) {
      error = ""
    }
    pushState()
    renderStatusLens()
  })

  ui.on("clear-transcript", () => clearTranscript())

  ui.on("clear-summary", () => {
    clearSummaryCard()
    clearInterimSummaryCard()
  })

  ui.on("clear-all", () => {
    stopTranscription()
    cancelTranscriptDeletion()
    transcriptGeneration += 1
    transcriptEndedAt = null
    lines = []
    interim = ""
    cancelSummaryDeletion()
    summaryCreatedAt = null
    summary = ""
    summaryPages = []
    cancelInterimSummaryDeletion()
    interimSummaryCreatedAt = null
    interimSummary = ""
    interimPages = []
    hideInterim()
    page = 0
    error = ""
    startedAt = null
    status = "idle"
    void purgeLegacySaved()
    pushState()
    renderStatusLens()
  })

  ui.on("share-summary", () => {
    if (!summary) return
    void session.system
      .share({title: "Conversation summary", text: summary})
      .catch(() => undefined)
  })

  ui.on("copy-summary", () => {
    if (!summary) return
    void session.system.copyToClipboard(summary).catch(() => undefined)
  })

  ui.on("share-interim-summary", () => {
    if (!interimSummary) return
    void session.system
      .share({title: "Interim conversation summary", text: interimSummary})
      .catch(() => undefined)
  })

  ui.on("copy-interim-summary", () => {
    if (!interimSummary) return
    void session.system
      .copyToClipboard(interimSummary)
      .catch(() => undefined)
  })

  await hydrate()
})
