/**
 * Translator — background JSContext entry point.
 *
 * Auto-detect live translator for the Even Realities G1. ONLY while the
 * user has explicitly switched listening on (phone UI Start button; it
 * never starts by itself), it subscribes to Mentra's translation module
 * as `session.translation.to(target)` — ANY source language into the
 * target (English by default). Mentra detects the spoken language, so
 * unlike the official Even translator there is no source language to
 * tick in advance, and no API key is needed.
 *
 * Lens: a minimal listening/paused indicator, or the current
 * translation only — a small "Spanish → English" label on line 1, then
 * the translation filling the full 5-line wall (dense 46-char wrap by
 * default). Interim results update live; when the utterance finishes,
 * pages auto-advance hands-free (default 15s per page) and the
 * translation auto-hides back to the listening indicator. The original
 * speech is never shown on the lens (phone-UI history only). No tap
 * instructions are ever shown — temple taps are not delivered to
 * miniapps on Charlie's G1, so controls are phone-based.
 *
 * Galaxy Watch bezel paging: same proven bridge as Context Lens — the
 * G1 Bezel phone companion posts silent notifications titled
 * G1_SCROLL_DOWN / G1_SCROLL_UP (and G1_SCROLL_TOP); only those titles
 * are acted on, everything else is ignored and never stored. Watch
 * button (same bridge): a tap posts G1_TOGGLE = start/pause listening;
 * a long press posts G1_AI = show the last translation again. Only the
 * open miniapp receives these; dedupe/debounce are shared with paging.
 *
 * Privacy: speech is transcribed/translated by Mentra's cloud only
 * while listening is on. Nothing is sent anywhere by this app itself.
 * Translation history (translations + originals) lives only in
 * background memory, auto-deletes after the retention setting
 * (default 10 minutes; 0 = "don't keep": not added to history, held
 * only briefly as the ephemeral last translation so the lens and the
 * watch long-press re-show still work, then deleted), and is never
 * persisted. Any history an old version saved is purged on load.
 * Sharing is manual only.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {
  AppState,
  Channels,
  LensDensity,
  Pace,
  TranslationItem,
} from "../shared/channels"

const DEFAULT_TARGET = "en-US"
const ALLOWED_TARGETS = [
  "en-US", "es-ES", "fr-FR", "de-DE", "it-IT", "pt-PT", "nl-NL",
  "pl-PL", "ja-JP", "zh-CN", "ko-KR", "ar-SA", "hi-IN", "ru-RU",
]
/** Seconds each finished translation page stays on the lens. */
const DEFAULT_HIDE_SEC = 15
const ALLOWED_HIDE = [10, 15, 30, 60]
/** Lens wrap widths — see Context Lens: font size is fixed on the G1. */
const DENSITY_WIDTHS: Record<LensDensity, number> = {
  comfortable: 38,
  dense: 46,
  maximum: 52,
}
const DEFAULT_DENSITY: LensDensity = "dense"
const DEFAULT_PACE: Pace = "fast"
/** Fast pace: phone-UI state pushes during interim speech are throttled
 *  so serialising history never delays the lens render. */
const INTERIM_PUSH_THROTTLE_MS = 400
/** How long an unproven interim waits for transcription evidence. */
const PENDING_INTERIM_MS = 4000
const LENS_LINES_PER_PAGE = 5
const WATCH_DEBOUNCE_MS = 250
const BEZEL_PAUSE_SEC = 30
const MANUAL_PAGE_PAUSE_SEC = 15
/** Cap in-memory history so it stays small. */
const MAX_HISTORY = 100
/** Translations (and originals) are memory-only and auto-deleted
 *  after this many minutes (rolling, from arrival). 0 = don't keep:
 *  not added to history at all. */
const DEFAULT_RETENTION_MIN = 10
const ALLOWED_RETENTION_MIN = [10, 2, 0]
/** "Don't keep" grace: the ephemeral last translation is held this
 *  long from arrival so the lens can show it and a watch long press
 *  can re-show it briefly; it is deleted once past this window and
 *  no longer on the lens (never mid-display). */
const DONT_KEEP_GRACE_MS = 90_000
/** Idle prune tick, so expiry happens even with no new speech. */
const PRUNE_TICK_MS = 5000
const NEXT_GESTURES = new Set(["swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])
const STORAGE_KEYS = {
  targetLanguage: "targetLanguage",
  hideSec: "hideSec",
  lensDensity: "lensDensity",
  pace: "pace",
  historyRetentionMin: "historyRetentionMin",
  // Legacy key from versions that persisted history. Only ever
  // overwritten with "" now, to purge anything an old version saved;
  // it is never read back. There is deliberately no history storage
  // key: translations/originals are never persisted.
  legacyHistory: "lastHistory",
} as const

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

function baseLanguage(code: string): string {
  return (code || "").toLowerCase().split(/[-_]/)[0]
}

/**
 * Normalise whatever Mentra puts in sourceLanguage to a base code.
 * The SDK types promise a BCP-47 string, but on-device English speech
 * was still shown, so the runtime value evidently is not always "en-*":
 * it may be empty, "auto", or a full language name ("English").
 * Returns "" when the source is unknown/undetected.
 */
const LANGUAGE_NAME_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(LANGUAGE_NAMES).map(([code, name]) => [name.toLowerCase(), code]),
)

function normalizeLanguage(raw: string | undefined | null): string {
  const value = (raw ?? "").trim().toLowerCase()
  if (!value || value === "auto" || value === "unknown" || value === "und") return ""
  if (LANGUAGE_NAME_TO_CODE[value]) return LANGUAGE_NAME_TO_CODE[value]
  return value.split(/[-_]/)[0]
}

const ENGLISH_STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "is", "are", "was", "were", "be",
  "been", "i", "you", "he", "she", "it", "we", "they", "my", "your", "his",
  "her", "our", "their", "this", "that", "these", "those", "to", "of", "in",
  "on", "at", "for", "with", "as", "by", "from", "not", "no", "yes", "do",
  "does", "did", "have", "has", "had", "will", "would", "can", "could",
  "what", "where", "when", "who", "how", "why", "there", "here", "if",
  "then", "than", "so", "very", "just", "about", "into", "over", "after",
  "before", "because", "please", "thank", "thanks", "hello", "good",
  "morning", "afternoon", "evening",
])

function tokensOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
}

/** Heuristic: does this text read as English? Used only as a gate. */
function looksEnglish(text: string): boolean {
  const tokens = tokensOf(text)
  if (tokens.length === 0) return false
  // Non-Latin scripts are certainly not English.
  if (/[\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/.test(text)) {
    return false
  }
  const hits = tokens.filter((t) => ENGLISH_STOPWORDS.has(t)).length
  if (tokens.length <= 3) return hits >= 1
  return hits >= 2 && hits / tokens.length >= 0.15
}

/** Token containment: how much of the shorter text appears in the longer. */
function textOverlap(a: string, b: string): number {
  const ta = new Set(tokensOf(a))
  const tb = new Set(tokensOf(b))
  if (ta.size === 0 || tb.size === 0) return 0
  let shared = 0
  for (const t of ta) if (tb.has(t)) shared += 1
  return shared / Math.min(ta.size, tb.size)
}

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

type WatchCommand = "next" | "prev" | "top" | "toggle" | "ai"

function matchWatchCommand(title: string, content: string): WatchCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_TOGGLE")) return "toggle"
  if (haystack.includes("G1_AI")) return "ai"
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>
  let listening = false
  /** Memory-only translation history (retention > 0 only). */
  let history: TranslationItem[] = []
  let historyRetentionMin = DEFAULT_RETENTION_MIN
  /** "Don't keep" ephemeral last translation: never in history, held
   *  only until ephemeralExpiresAt (and until it leaves the lens) so
   *  the lens display and watch long-press re-show still work. */
  let ephemeral: TranslationItem | null = null
  let ephemeralExpiresAt: number | null = null
  let interim = ""
  let interimSource = ""
  let interimAt: number | null = null
  let currentId: number | null = null
  let error = ""
  let notice = ""
  let targetLanguage = DEFAULT_TARGET
  let hideSec = DEFAULT_HIDE_SEC
  let lensDensity: LensDensity = DEFAULT_DENSITY
  let pace: Pace = DEFAULT_PACE
  let onLens = false
  /** True while the on-lens text is a live interim (no auto-hide yet). */
  let interimOnLens = false
  let pageTimer: ReturnType<typeof setTimeout> | null = null
  let translationCount = 0
  let startedAt: number | null = null
  let page = 0
  let pages: string[] = []
  let unsubscribeTranslation: (() => void) | null = null
  let unsubscribeTranscription: (() => void) | null = null
  /** Most recent auto-detect transcription, used to gate translations
   *  whose sourceLanguage Mentra did not reliably report. */
  let lastTranscription: {language: string; text: string; at: number} | null = null
  let ignoredCount = 0
  let lastSourceSeen = ""
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastWatchCommand: WatchCommand | null = null
  let lastWatchAt: number | null = null
  let watchCount = 0
  let watchNote = ""
  /** Brief lens note (e.g. "No translation yet"), then status returns. */
  let lensNote = ""
  let lensNoteTimer: ReturnType<typeof setTimeout> | null = null
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let nextId = 1
  /** Utterance ids already recorded as final, to dedupe redelivery. */
  const seenUtterances = new Set<string>()
  /** Source already proven non-target for an utterance: later interims
   *  of the same utterance skip the full gate (fast path). */
  const provenSource = new Map<string, string>()
  /** Latest interim held back only for lack of language evidence;
   *  re-checked the moment a transcription event lands. */
  let pendingInterim: {text: string; rawSource: string; originalText?: string; utteranceId?: string; at: number} | null = null
  let lastEventAt: number | null = null
  let lastEventKind = ""
  let lastRenderMs: number | null = null
  let lastInterimPushAt = 0
  let lastRenderedKey = ""
  let manualPageAt = 0

  function currentItem(): TranslationItem | null {
    if (ephemeral && ephemeral.id === currentId) return ephemeral
    return history.find((h) => h.id === currentId) ?? null
  }

  /** Newest translation still held, from history or the ephemeral
   *  "don't keep" slot — what a watch long press re-shows. */
  function lastItem(): TranslationItem | null {
    const newest = history[0] ?? null
    if (ephemeral && (!newest || ephemeral.at >= newest.at)) return ephemeral
    return newest
  }

  function lensWidth(): number {
    return DENSITY_WIDTHS[lensDensity]
  }

  function labelFor(source: string, target: string): string {
    return `${languageName(source)} → ${languageName(target)}`
  }

  function refreshPages(): void {
    if (interimOnLens && interim) {
      pages = paginate(
        `${labelFor(interimSource, targetLanguage)}\n${interim}`,
        lensWidth(),
        LENS_LINES_PER_PAGE,
      )
    } else {
      const item = currentItem()
      pages = item
        ? paginate(
            `${labelFor(item.sourceLanguage, item.targetLanguage)}\n${item.text}`,
            lensWidth(),
            LENS_LINES_PER_PAGE,
          )
        : []
    }
    page = Math.min(page, Math.max(pages.length - 1, 0))
  }

  function snapshot(): AppState {
    return {
      listening,
      history,
      historyRetentionMin,
      interim,
      interimSource,
      currentId,
      error,
      notice,
      targetLanguage,
      hideSec,
      lensDensity,
      pace,
      lastEventAt,
      lastEventKind,
      lastRenderMs,
      onLens,
      translationCount,
      ignoredCount,
      lastSourceSeen,
      startedAt,
      page,
      pageCount: Math.max(pages.length, 1),
      lastInput,
      lastInputAt,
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
    const key = `T:${title}\n${body}`
    if (key === lastRenderedKey) return
    lastRenderedKey = key
    const {w, h} = canvas()
    const titleH = Math.round(h * 0.18)
    void session.display.render([
      {type: "text", id: "title", box: {x: 0, y: 0, w, h: titleH}, text: title},
      {
        type: "text",
        id: "body",
        box: {x: 0, y: titleH, w, h: h - titleH},
        text: body,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function renderLensFull(text: string): void {
    const key = `F:${text}`
    if (key === lastRenderedKey) return
    lastRenderedKey = key
    const {w, h} = canvas()
    void session.display.render([
      {
        type: "text",
        id: "body",
        box: {x: 0, y: 0, w, h},
        text,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function clearLensNote(): void {
    lensNote = ""
    if (lensNoteTimer !== null) {
      clearTimeout(lensNoteTimer)
      lensNoteTimer = null
    }
  }

  function showLensNote(text: string): void {
    lensNote = text
    if (lensNoteTimer !== null) clearTimeout(lensNoteTimer)
    lensNoteTimer = setTimeout(() => {
      lensNoteTimer = null
      lensNote = ""
      renderStatusLens()
    }, 2500)
    renderStatusLens()
  }

  function renderStatusLens(): void {
    const header = `Translator · ${listening ? "listening" : "paused"}`
    if (lensNote) {
      renderLens(header, lensNote)
      return
    }
    if (error) {
      renderLens(header, error)
      return
    }
    if (onLens && pages.length > 0) {
      let text = pages[page] ?? ""
      if (pages.length > 1) {
        const indicator = ` ·${page + 1}/${pages.length}`
        const lines = text.split("\n")
        const last = lines[lines.length - 1] ?? ""
        if (last.length + indicator.length <= lensWidth()) {
          lines[lines.length - 1] = last + indicator
          text = lines.join("\n")
        }
      }
      renderLensFull(text)
      return
    }
    renderLens(header, listening ? "● listening" : "○ paused")
  }

  // ---- on-lens display window -------------------------------------------
  // Interim translations stay up while the person is speaking. Once the
  // final lands, pages auto-advance every hideSec and the translation
  // auto-hides after the last page. Manual/bezel paging pauses briefly.

  function cancelPageTimer(): void {
    if (pageTimer !== null) {
      clearTimeout(pageTimer)
      pageTimer = null
    }
  }

  function armPageTimer(extraSec = 0): void {
    cancelPageTimer()
    pageTimer = setTimeout(
      () => {
        pageTimer = null
        if (!onLens || interimOnLens) return
        if (page < pages.length - 1) {
          page += 1
          pushState()
          renderStatusLens()
          armPageTimer()
        } else {
          onLens = false
          // Leaving the lens may make a "don't keep" translation
          // deletable straight away.
          pruneHistory()
          pushState()
          renderStatusLens()
        }
      },
      (hideSec + extraSec) * 1000,
    )
  }

  function hideFromLens(): void {
    cancelPageTimer()
    onLens = false
    interimOnLens = false
  }

  // ---- privacy: memory-only history, rolling auto-delete ----------------

  /** Overwrite any history an old version persisted. Never read back. */
  async function purgeLegacyHistory(): Promise<void> {
    try {
      await session.storage.setMultiple({
        [STORAGE_KEYS.legacyHistory]: "",
      })
    } catch {
      // best-effort
    }
  }

  /**
   * Rolling auto-delete. History entries (translation + original)
   * older than the retention setting are dropped, including the
   * current/last translation — if it is still on the lens, it comes
   * off the lens too. Retention 0 ("don't keep") holds no history at
   * all; the ephemeral last translation is dropped once past its
   * brief grace window and no longer displayed (never mid-display,
   * so a long translation is not yanked away while being read; once
   * hidden past the window it cannot be re-shown). A stale interim
   * and the gating transcription are dropped on the same clock.
   * Returns true if anything changed (caller pushes state).
   */
  function pruneHistory(now = Date.now()): boolean {
    let changed = false
    if (historyRetentionMin === 0) {
      if (history.length > 0) {
        history = []
        changed = true
      }
    } else {
      const cutoff = now - historyRetentionMin * 60_000
      const kept = history.filter((h) => h.at >= cutoff)
      if (kept.length !== history.length) {
        history = kept
        changed = true
      }
    }
    if (
      ephemeral &&
      ephemeralExpiresAt !== null &&
      now >= ephemeralExpiresAt &&
      !(onLens && !interimOnLens && currentId === ephemeral.id)
    ) {
      ephemeral = null
      ephemeralExpiresAt = null
      changed = true
    }
    // Current translation expired (from history or the ephemeral
    // slot): take it off the lens and drop the reference, so the
    // last-translation re-show cannot resurrect it.
    if (currentId !== null && !currentItem()) {
      if (onLens && !interimOnLens) {
        hideFromLens()
        pages = []
        page = 0
      }
      currentId = lastItem()?.id ?? null
      changed = true
    }
    const interimLimitMs =
      historyRetentionMin === 0
        ? DONT_KEEP_GRACE_MS
        : historyRetentionMin * 60_000
    if (interim && interimAt !== null && now - interimAt >= interimLimitMs) {
      interim = ""
      interimSource = ""
      interimAt = null
      if (interimOnLens) hideFromLens()
      changed = true
    }
    // Original-speech text held only to gate target-language echoes;
    // the gate itself only looks back 15s, so drop it promptly.
    if (lastTranscription && now - lastTranscription.at > 60_000) {
      lastTranscription = null
    }
    if (pendingInterim && now - pendingInterim.at >= PENDING_INTERIM_MS) {
      pendingInterim = null
    }
    if (changed) {
      refreshPages()
      renderStatusLens()
    }
    return changed
  }

  /** Clear translations now: history, the ephemeral last translation
   *  and any interim/original held for gating. Listening state is
   *  untouched (unlike clear-all, which also stops). */
  function clearHistoryNow(): void {
    history = []
    ephemeral = null
    ephemeralExpiresAt = null
    interim = ""
    interimSource = ""
    interimAt = null
    pendingInterim = null
    lastTranscription = null
    currentId = null
    hideFromLens()
    pages = []
    page = 0
    notice = "Translations cleared."
    void purgeLegacyHistory()
    pushState()
    renderStatusLens()
  }

  // Idle expiry: prune on a tick so translations auto-delete even
  // when no new speech arrives.
  setInterval(() => {
    if (pruneHistory()) pushState()
  }, PRUNE_TICK_MS)

  async function hydrate(): Promise<void> {
    try {
      const stored = await session.storage.getAll()
      const storedTarget = stored[STORAGE_KEYS.targetLanguage]
      if (storedTarget && ALLOWED_TARGETS.includes(storedTarget)) {
        targetLanguage = storedTarget
      }
      const storedHide = Number(stored[STORAGE_KEYS.hideSec])
      if (ALLOWED_HIDE.includes(storedHide)) hideSec = storedHide
      const storedDensity = stored[STORAGE_KEYS.lensDensity]
      if (
        storedDensity === "comfortable" ||
        storedDensity === "dense" ||
        storedDensity === "maximum"
      ) {
        lensDensity = storedDensity
      }
      const storedPace = stored[STORAGE_KEYS.pace]
      if (storedPace === "fast" || storedPace === "normal") pace = storedPace
      const storedRetentionRaw = stored[STORAGE_KEYS.historyRetentionMin]
      if (storedRetentionRaw !== undefined && storedRetentionRaw !== "") {
        const storedRetention = Number(storedRetentionRaw)
        if (ALLOWED_RETENTION_MIN.includes(storedRetention)) {
          historyRetentionMin = storedRetention
        }
      }
      // History is memory-only and never restored. Anything an old
      // version saved under the legacy key is purged below, unread.
      // Listening never resumes on its own.
    } catch {
      // first run: start clean
    }
    history = []
    ephemeral = null
    ephemeralExpiresAt = null
    currentId = null
    await purgeLegacyHistory()
    refreshPages()
    pushState()
    renderStatusLens()
  }

  // ---- listening --------------------------------------------------------

  /**
   * Decide whether an event is a genuine translation of non-target
   * speech. Fail closed: only show when there is positive evidence the
   * speech was NOT already in the target language. Mentra's
   * sourceLanguage alone proved unreliable for English speech on
   * device (v1.0.0 showed English), so layer the checks:
   *  1. Reported source, normalised (codes, full names, "auto").
   *  2. Original vs translated text: near-identical = pass-through.
   *  3. Original text reading as English (when target is English).
   *  4. Concurrent auto-detect transcription language/text.
   * Returns the source code to label the card with, or null to ignore.
   */
  function genuineSource(
    rawSource: string,
    text: string,
    originalText: string | undefined,
  ): string | null {
    const target = baseLanguage(targetLanguage)
    const source = normalizeLanguage(rawSource)
    if (source) return source === target ? null : source

    const original = (originalText ?? "").trim()
    if (original) {
      // Same words in and out = speech already in the target language.
      if (textOverlap(original, text) >= 0.7) return null
      if (target === "en" && looksEnglish(original)) return null
      // Original clearly differs and does not read as the target:
      // a real translation, source just unreported.
      return ""
    }

    const recent =
      lastTranscription && Date.now() - lastTranscription.at < 15000
        ? lastTranscription
        : null
    if (recent) {
      if (recent.language) {
        return recent.language === target ? null : recent.language
      }
      if (recent.text && textOverlap(recent.text, text) >= 0.7) return null
      if (target === "en" && recent.text && looksEnglish(recent.text)) return null
    }
    // No evidence either way: show nothing rather than echo English.
    return null
  }

  function ignoreEvent(): void {
    ignoredCount += 1
    // If an interim of this speech is already on the lens, take it down.
    if (interimOnLens) {
      interim = ""
      interimSource = ""
      interimAt = null
      hideFromLens()
      refreshPages()
      renderStatusLens()
    }
    if (Date.now() - lastInterimPushAt >= INTERIM_PUSH_THROTTLE_MS) {
      lastInterimPushAt = Date.now()
      pushState()
    }
  }

  function showInterim(text: string, source: string): void {
    const t0 = Date.now()
    interim = text
    interimSource = source
    interimAt = Date.now()
    interimOnLens = true
    onLens = true
    cancelPageTimer()
    refreshPages()
    // Fast pace follows the newest words: jump to the last page as the
    // interim grows, unless the user just paged manually with the bezel.
    if (pace === "fast" && Date.now() - manualPageAt > 10000) {
      page = Math.max(pages.length - 1, 0)
    }
    // Lens first, phone UI after (throttled): the HUD is the product.
    renderStatusLens()
    lastRenderMs = Date.now() - t0
    if (pace !== "fast" || Date.now() - lastInterimPushAt >= INTERIM_PUSH_THROTTLE_MS) {
      lastInterimPushAt = Date.now()
      pushState()
    }
  }

  function subscribeTranslation(): void {
    if (unsubscribeTranslation) {
      unsubscribeTranslation()
      unsubscribeTranslation = null
    }
    if (unsubscribeTranscription) {
      unsubscribeTranscription()
      unsubscribeTranscription = null
    }
    // Concurrent auto-detect transcription purely as a language gate
    // for translation events with an unreported source. Its text is
    // never shown or stored.
    try {
      unsubscribeTranscription = session.transcription.on((data) => {
        if (pruneHistory()) pushState()
        lastTranscription = {
          language: normalizeLanguage(data.language),
          text: (data.text ?? "").trim(),
          at: Date.now(),
        }
        // An interim held only for lack of evidence may be provable now:
        // show it immediately instead of waiting for the next event.
        if (pendingInterim && Date.now() - pendingInterim.at < PENDING_INTERIM_MS) {
          const pending = pendingInterim
          const source = genuineSource(pending.rawSource, pending.text, pending.originalText)
          if (source !== null) {
            pendingInterim = null
            lastEventKind = "interim (buffered, shown on evidence)"
            showInterim(pending.text, source)
          } else if (lastTranscription.language) {
            // Evidence arrived and it is target-language speech: drop it.
            pendingInterim = null
          }
        } else if (pendingInterim) {
          pendingInterim = null
        }
      })
    } catch {
      unsubscribeTranscription = null
    }
    // Any source language → target. Mentra auto-detects the source.
    unsubscribeTranslation = session.translation.to(targetLanguage, (data) => {
      if (pruneHistory()) pushState()
      const text = (data.text ?? "").trim()
      if (!text) return
      lastEventAt = Date.now()
      lastSourceSeen = data.sourceLanguage ?? ""
      // Fast path: this utterance already proved non-target.
      const cached = data.utteranceId ? provenSource.get(data.utteranceId) : undefined
      const source = cached !== undefined
        ? cached
        : genuineSource(data.sourceLanguage ?? "", text, data.originalText)
      // Speech already in the target language shows nothing.
      if (source === null) {
        lastEventKind = data.isFinal ? "final ignored (target language)" : "interim held/ignored"
        if (!data.isFinal && pace === "fast") {
          // Might just lack evidence yet: buffer briefly and re-check
          // when the transcription event lands (see above). Fail-closed
          // is unchanged — nothing shows until proven non-target.
          pendingInterim = {
            text,
            rawSource: data.sourceLanguage ?? "",
            originalText: data.originalText,
            utteranceId: data.utteranceId,
            at: Date.now(),
          }
        }
        ignoreEvent()
        return
      }
      if (data.utteranceId) provenSource.set(data.utteranceId, source)
      pendingInterim = null
      error = ""
      clearLensNote()
      if (!data.isFinal) {
        lastEventKind = "interim"
        if (text === interim && interimOnLens) {
          interimAt = Date.now()
          return
        }
        showInterim(text, source)
        return
      }
      lastEventKind = "final"
      if (data.utteranceId) provenSource.delete(data.utteranceId)
      // Final: record once per utterance.
      if (data.utteranceId) {
        if (seenUtterances.has(data.utteranceId)) return
        if (seenUtterances.size > 500) seenUtterances.clear()
        seenUtterances.add(data.utteranceId)
      }
      const last = lastItem()
      if (last && last.text === text && Date.now() - last.at < 3000) return
      const item: TranslationItem = {
        id: nextId++,
        at: Date.now(),
        sourceLanguage: source,
        targetLanguage: data.targetLanguage || targetLanguage,
        text,
        originalText: data.originalText?.trim() || undefined,
      }
      if (historyRetentionMin === 0) {
        // Don't keep: never added to history. Held only briefly as
        // the ephemeral last translation for the lens display and a
        // watch long-press re-show, then auto-deleted by prune.
        ephemeral = item
        ephemeralExpiresAt = item.at + DONT_KEEP_GRACE_MS
      } else {
        history = [item, ...history].slice(0, MAX_HISTORY)
      }
      currentId = item.id
      translationCount += 1
      interim = ""
      interimSource = ""
      interimAt = null
      interimOnLens = false
      page = 0
      refreshPages()
      onLens = true
      armPageTimer()
      renderStatusLens()
      pushState()
    })
  }

  function startListening(): void {
    if (listening) return
    clearLensNote()
    listening = true
    error = ""
    notice = ""
    hideFromLens()
    pruneHistory()
    startedAt = Date.now()
    try {
      subscribeTranslation()
    } catch {
      error =
        "Mentra could not start translation. Check the microphone permission for Translator, then try Start again."
      listening = false
    }
    pushState()
    renderStatusLens()
  }

  function stopListening(): void {
    if (!listening) return
    clearLensNote()
    listening = false
    if (unsubscribeTranslation) {
      unsubscribeTranslation()
      unsubscribeTranslation = null
    }
    if (unsubscribeTranscription) {
      unsubscribeTranscription()
      unsubscribeTranscription = null
    }
    lastTranscription = null
    try {
      session.translation.stop()
    } catch {
      // already torn down
    }
    try {
      session.transcription.stop()
    } catch {
      // already torn down
    }
    interim = ""
    interimSource = ""
    interimAt = null
    pendingInterim = null
    hideFromLens()
    // History itself is kept until its retention expiry (so a watch
    // long press can still re-show the last translation); anything
    // already expired — including a "don't keep" translation past
    // its grace window now it has left the lens — goes now.
    pruneHistory()
    pushState()
    renderStatusLens()
  }

  function clearAll(): void {
    stopListening()
    history = []
    ephemeral = null
    ephemeralExpiresAt = null
    interim = ""
    interimSource = ""
    interimAt = null
    pendingInterim = null
    lastTranscription = null
    currentId = null
    hideFromLens()
    pages = []
    page = 0
    error = ""
    notice = ""
    translationCount = 0
    ignoredCount = 0
    lastSourceSeen = ""
    startedAt = null
    void purgeLegacyHistory()
    pushState()
    renderStatusLens()
  }

  // ---- paging -----------------------------------------------------------

  function setPage(next: number, pauseExtraSec = MANUAL_PAGE_PAUSE_SEC): void {
    // An expired translation must not be paged back onto the lens
    // (pruning it leaves no pages).
    if (pruneHistory() && pages.length === 0) {
      pushState()
      return
    }
    if (pages.length === 0) return
    manualPageAt = Date.now()
    page = Math.min(Math.max(next, 0), pages.length - 1)
    onLens = true
    if (!interimOnLens) armPageTimer(pauseExtraSec)
    pushState()
    renderStatusLens()
  }

  function showItem(id: number): void {
    pruneHistory()
    // History items, plus the ephemeral "don't keep" last translation
    // while it is still within its brief grace window.
    if (!history.some((h) => h.id === id) && ephemeral?.id !== id) return
    clearLensNote()
    currentId = id
    interimOnLens = false
    page = 0
    error = ""
    refreshPages()
    onLens = true
    armPageTimer()
    pushState()
    renderStatusLens()
  }

  // ---- Galaxy Watch bezel paging ----------------------------------------

  function applyWatchCommand(command: WatchCommand): void {
    pruneHistory()
    watchCount += 1
    lastWatchCommand = command
    lastWatchAt = Date.now()
    if (command === "toggle") {
      // Watch button tap: start/pause listening, same as phone Start/Stop.
      if (listening) {
        stopListening()
        watchNote = "paused listening"
      } else {
        startListening()
        watchNote = listening ? "started listening" : "could not start listening"
      }
      pushState()
      return
    }
    if (command === "ai") {
      // Watch button long press: show the last translation again,
      // while it is still held (retention window, or the brief
      // "don't keep" grace window). Once expired it is gone.
      const last = lastItem()
      if (last) {
        showItem(last.id)
        watchNote = "showing last translation again"
      } else if (historyRetentionMin === 0) {
        watchNote = "no translation kept (Don't keep)"
        showLensNote("No translation kept")
      } else {
        watchNote = "no translation yet"
        showLensNote("No translation yet")
      }
      pushState()
      return
    }
    if (!onLens || pages.length === 0 || error) {
      watchNote = error ? "translation hidden by error" : "no translation on lens"
      pushState()
      return
    }
    const target = command === "next" ? page + 1 : command === "prev" ? page - 1 : 0
    const pauseExtraSec = Math.max(0, BEZEL_PAUSE_SEC - hideSec)
    setPage(target, pauseExtraSec)
    watchNote = `page ${page + 1}/${pages.length}`
    pushState()
  }

  session.phone.notifications.on((data) => {
    const command = matchWatchCommand(data.title ?? "", data.content ?? "")
    if (!command) return
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) return
    if (data.notificationId) {
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (now - lastWatchCommandAt < WATCH_DEBOUNCE_MS) return
    lastWatchCommandAt = now
    applyWatchCommand(command)
  })

  // ---- glasses input (diagnostic only; not relied on) -------------------

  function recordInput(kind: string): void {
    lastInput = kind
    lastInputAt = Date.now()
  }

  session.input.onTouch((data) => {
    recordInput(data.kind)
    if (data.kind === "single_tap") {
      if (onLens && pages.length > 1 && page < pages.length - 1) setPage(page + 1)
      else if (listening) stopListening()
      else startListening()
    } else if (data.kind === "long_press") {
      clearAll()
    } else if (NEXT_GESTURES.has(data.kind)) {
      if (onLens) setPage(page + 1)
      pushState()
    } else if (PREV_GESTURES.has(data.kind)) {
      if (onLens) setPage(page - 1)
      pushState()
    } else {
      pushState()
    }
  })

  session.input.onButtonPress((data) => {
    recordInput(data.pressType === "long" ? "button_long" : "button_short")
    if (data.pressType === "long") clearAll()
    else if (listening) stopListening()
    else startListening()
  })

  // ---- phone UI commands ------------------------------------------------

  ui.onOpen(() => {
    pruneHistory()
    pushState()
  })
  ui.on("request-state", () => {
    pruneHistory()
    pushState()
  })
  ui.on("start-listening", () => startListening())
  ui.on("stop-listening", () => stopListening())
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))
  ui.on("show-item", ({id}) => showItem(id))
  ui.on("clear-all", () => clearAll())
  ui.on("clear-history", () => clearHistoryNow())

  ui.on("save-settings", ({targetLanguage: newTarget, hideSec: newHide, lensDensity: newDensity, pace: newPace, historyRetentionMin: newRetention}) => {
    const targetChanged =
      ALLOWED_TARGETS.includes(newTarget) && newTarget !== targetLanguage
    if (ALLOWED_TARGETS.includes(newTarget)) targetLanguage = newTarget
    if (ALLOWED_HIDE.includes(newHide)) hideSec = newHide
    if (newDensity === "comfortable" || newDensity === "dense" || newDensity === "maximum") {
      lensDensity = newDensity
    }
    if (newPace === "fast" || newPace === "normal") pace = newPace
    const retentionChanged =
      ALLOWED_RETENTION_MIN.includes(newRetention) &&
      newRetention !== historyRetentionMin
    if (ALLOWED_RETENTION_MIN.includes(newRetention)) {
      historyRetentionMin = newRetention
    }
    // A shorter retention (or Don't keep) deletes anything now too
    // old straight away, including a translation still on the lens.
    pruneHistory()
    if (retentionChanged && historyRetentionMin === 0) {
      notice =
        "Don't keep is on — history cleared; new translations won't be kept."
    }
    void session.storage
      .setMultiple({
        [STORAGE_KEYS.targetLanguage]: targetLanguage,
        [STORAGE_KEYS.hideSec]: String(hideSec),
        [STORAGE_KEYS.lensDensity]: lensDensity,
        [STORAGE_KEYS.pace]: pace,
        [STORAGE_KEYS.historyRetentionMin]: String(historyRetentionMin),
        [STORAGE_KEYS.legacyHistory]: "",
      })
      .catch(() => undefined)
    // Re-subscribe immediately if listening and the target changed.
    if (targetChanged && listening) {
      interim = ""
      interimSource = ""
      interimAt = null
      hideFromLens()
      try {
        subscribeTranslation()
      } catch {
        error = "Mentra could not restart translation for the new language."
      }
    }
    refreshPages()
    if (onLens && !interimOnLens) armPageTimer()
    pushState()
    renderStatusLens()
  })

  ui.on("share-item", ({id}) => {
    pruneHistory()
    const item = history.find((h) => h.id === id)
    if (!item) return
    void session.system
      .share({
        title: labelFor(item.sourceLanguage, item.targetLanguage),
        text: item.originalText
          ? `${item.originalText}\n→ ${item.text}`
          : item.text,
      })
      .catch(() => undefined)
  })

  await hydrate()
})
