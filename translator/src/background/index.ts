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
 * are acted on, everything else is ignored and never stored.
 *
 * Privacy: speech is transcribed/translated by Mentra's cloud only
 * while listening is on. Nothing is sent anywhere by this app itself;
 * history is stored on the phone only; sharing is manual only.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {
  AppState,
  Channels,
  LensDensity,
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
const LENS_LINES_PER_PAGE = 5
const BEZEL_DEBOUNCE_MS = 250
const BEZEL_PAUSE_SEC = 30
const MANUAL_PAGE_PAUSE_SEC = 15
/** Cap stored history so storage stays small. */
const MAX_HISTORY = 100
const NEXT_GESTURES = new Set(["swipe_down", "swipe_forward", "down_swipe", "forward_swipe"])
const PREV_GESTURES = new Set(["swipe_up", "swipe_backward", "up_swipe", "backward_swipe"])
const STORAGE_KEYS = {
  targetLanguage: "targetLanguage",
  hideSec: "hideSec",
  lensDensity: "lensDensity",
  history: "lastHistory",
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

type BezelCommand = "next" | "prev" | "top"

function matchBezelCommand(title: string, content: string): BezelCommand | null {
  const haystack = `${title} ${content}`.toUpperCase()
  if (haystack.includes("G1_SCROLL_TOP")) return "top"
  if (haystack.includes("G1_SCROLL_DOWN") || haystack.includes("G1 NEXT")) return "next"
  if (haystack.includes("G1_SCROLL_UP") || haystack.includes("G1 PREV")) return "prev"
  return null
}

registerMiniapp(async (session) => {
  const ui = session.ui as unknown as UIModule<Channels>
  let listening = false
  let history: TranslationItem[] = []
  let interim = ""
  let interimSource = ""
  let currentId: number | null = null
  let error = ""
  let notice = ""
  let targetLanguage = DEFAULT_TARGET
  let hideSec = DEFAULT_HIDE_SEC
  let lensDensity: LensDensity = DEFAULT_DENSITY
  let onLens = false
  /** True while the on-lens text is a live interim (no auto-hide yet). */
  let interimOnLens = false
  let pageTimer: ReturnType<typeof setTimeout> | null = null
  let translationCount = 0
  let startedAt: number | null = null
  let page = 0
  let pages: string[] = []
  let unsubscribeTranslation: (() => void) | null = null
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastBezelCommand: BezelCommand | null = null
  let lastBezelAt: number | null = null
  let bezelCount = 0
  let bezelNote = ""
  const seenNotificationIds = new Set<string>()
  let lastBezelCommandAt = 0
  let nextId = 1
  /** Utterance ids already recorded as final, to dedupe redelivery. */
  const seenUtterances = new Set<string>()

  function currentItem(): TranslationItem | null {
    return history.find((h) => h.id === currentId) ?? null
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
      interim,
      interimSource,
      currentId,
      error,
      notice,
      targetLanguage,
      hideSec,
      lensDensity,
      onLens,
      translationCount,
      startedAt,
      page,
      pageCount: Math.max(pages.length, 1),
      lastInput,
      lastInputAt,
      lastBezelCommand,
      lastBezelAt,
      bezelCount,
      bezelNote,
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

  function renderStatusLens(): void {
    const header = `Translator · ${listening ? "listening" : "paused"}`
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

  // ---- persistence ------------------------------------------------------

  async function persistHistory(): Promise<void> {
    try {
      await session.storage.setMultiple({
        [STORAGE_KEYS.history]: JSON.stringify(history.slice(0, MAX_HISTORY)),
      })
    } catch {
      // best-effort
    }
  }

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
      const rawHistory = stored[STORAGE_KEYS.history]
      if (rawHistory) {
        const parsed: unknown = JSON.parse(rawHistory)
        if (Array.isArray(parsed)) {
          history = parsed.filter(
            (h): h is TranslationItem =>
              typeof h === "object" &&
              h !== null &&
              typeof (h as TranslationItem).text === "string",
          )
        }
      }
      if (history.length > 0) {
        currentId = history[0].id
        nextId = Math.max(...history.map((h) => h.id)) + 1
      }
      // Restored history is phone-UI only; nothing goes back on the lens
      // and listening never resumes on its own.
    } catch {
      // first run: start clean
    }
    refreshPages()
    pushState()
    renderStatusLens()
  }

  // ---- listening --------------------------------------------------------

  function subscribeTranslation(): void {
    if (unsubscribeTranslation) {
      unsubscribeTranslation()
      unsubscribeTranslation = null
    }
    // Any source language → target. Mentra auto-detects the source.
    unsubscribeTranslation = session.translation.to(targetLanguage, (data) => {
      const text = (data.text ?? "").trim()
      if (!text) return
      const source = data.sourceLanguage ?? ""
      // Speech already in the target language needs no translation card.
      if (source && baseLanguage(source) === baseLanguage(targetLanguage)) {
        return
      }
      error = ""
      if (!data.isFinal) {
        interim = text
        interimSource = source
        interimOnLens = true
        onLens = true
        cancelPageTimer()
        // Keep the reader on the page they are on if they bezel-paged;
        // otherwise follow the newest text from page 1.
        refreshPages()
        pushState()
        renderStatusLens()
        return
      }
      // Final: record once per utterance.
      if (data.utteranceId) {
        if (seenUtterances.has(data.utteranceId)) return
        if (seenUtterances.size > 500) seenUtterances.clear()
        seenUtterances.add(data.utteranceId)
      }
      const last = history[0]
      if (last && last.text === text && Date.now() - last.at < 3000) return
      const item: TranslationItem = {
        id: nextId++,
        at: Date.now(),
        sourceLanguage: source,
        targetLanguage: data.targetLanguage || targetLanguage,
        text,
        originalText: data.originalText?.trim() || undefined,
      }
      history = [item, ...history].slice(0, MAX_HISTORY)
      currentId = item.id
      translationCount += 1
      interim = ""
      interimSource = ""
      interimOnLens = false
      page = 0
      refreshPages()
      onLens = true
      armPageTimer()
      void persistHistory()
      pushState()
      renderStatusLens()
    })
  }

  function startListening(): void {
    if (listening) return
    listening = true
    error = ""
    notice = ""
    hideFromLens()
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
    listening = false
    if (unsubscribeTranslation) {
      unsubscribeTranslation()
      unsubscribeTranslation = null
    }
    try {
      session.translation.stop()
    } catch {
      // already torn down
    }
    interim = ""
    interimSource = ""
    hideFromLens()
    void persistHistory()
    pushState()
    renderStatusLens()
  }

  function clearAll(): void {
    stopListening()
    history = []
    interim = ""
    interimSource = ""
    currentId = null
    pages = []
    page = 0
    error = ""
    notice = ""
    translationCount = 0
    startedAt = null
    void persistHistory()
    pushState()
    renderStatusLens()
  }

  // ---- paging -----------------------------------------------------------

  function setPage(next: number, pauseExtraSec = MANUAL_PAGE_PAUSE_SEC): void {
    if (pages.length === 0) return
    page = Math.min(Math.max(next, 0), pages.length - 1)
    onLens = true
    if (!interimOnLens) armPageTimer(pauseExtraSec)
    pushState()
    renderStatusLens()
  }

  function showItem(id: number): void {
    if (!history.some((h) => h.id === id)) return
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

  function applyBezelCommand(command: BezelCommand): void {
    bezelCount += 1
    lastBezelCommand = command
    lastBezelAt = Date.now()
    if (!onLens || pages.length === 0 || error) {
      bezelNote = error ? "translation hidden by error" : "no translation on lens"
      pushState()
      return
    }
    const target = command === "next" ? page + 1 : command === "prev" ? page - 1 : 0
    const pauseExtraSec = Math.max(0, BEZEL_PAUSE_SEC - hideSec)
    setPage(target, pauseExtraSec)
    bezelNote = `page ${page + 1}/${pages.length}`
    pushState()
  }

  session.phone.notifications.on((data) => {
    const command = matchBezelCommand(data.title ?? "", data.content ?? "")
    if (!command) return
    if (data.notificationId && seenNotificationIds.has(data.notificationId)) return
    if (data.notificationId) {
      if (seenNotificationIds.size > 500) seenNotificationIds.clear()
      seenNotificationIds.add(data.notificationId)
    }
    const now = Date.now()
    if (now - lastBezelCommandAt < BEZEL_DEBOUNCE_MS) return
    lastBezelCommandAt = now
    applyBezelCommand(command)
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

  ui.onOpen(() => pushState())
  ui.on("request-state", () => pushState())
  ui.on("start-listening", () => startListening())
  ui.on("stop-listening", () => stopListening())
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))
  ui.on("show-item", ({id}) => showItem(id))
  ui.on("clear-all", () => clearAll())

  ui.on("save-settings", ({targetLanguage: newTarget, hideSec: newHide, lensDensity: newDensity}) => {
    const targetChanged =
      ALLOWED_TARGETS.includes(newTarget) && newTarget !== targetLanguage
    if (ALLOWED_TARGETS.includes(newTarget)) targetLanguage = newTarget
    if (ALLOWED_HIDE.includes(newHide)) hideSec = newHide
    if (newDensity === "comfortable" || newDensity === "dense" || newDensity === "maximum") {
      lensDensity = newDensity
    }
    void session.storage
      .setMultiple({
        [STORAGE_KEYS.targetLanguage]: targetLanguage,
        [STORAGE_KEYS.hideSec]: String(hideSec),
        [STORAGE_KEYS.lensDensity]: lensDensity,
      })
      .catch(() => undefined)
    // Re-subscribe immediately if listening and the target changed.
    if (targetChanged && listening) {
      interim = ""
      interimSource = ""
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
