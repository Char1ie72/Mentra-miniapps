/**
 * Watch Scroll Test — background JSContext entry point.
 *
 * Proves watch-to-lens scrolling without glasses gestures (Mentra does
 * not deliver G1 temple taps to miniapps on Charlie's glasses, and
 * double tap is Mentra's screen-off). The chain being tested:
 *
 *   Galaxy Watch button (MacroDroid companion)
 *     -> MacroDroid macro on the Pixel posts a notification
 *       titled G1_SCROLL_DOWN / G1_SCROLL_UP / G1_SCROLL_TOP
 *     -> this miniapp sees it via session.phone.notifications.on(...)
 *     -> lens page changes via session.display.render(...)
 *
 * Command protocol (case-insensitive, matched against title + content):
 *   contains "G1_SCROLL_DOWN" or "G1 NEXT"  -> next page
 *   contains "G1_SCROLL_UP"   or "G1 PREV"  -> previous page
 *   contains "G1_SCROLL_TOP"                -> first page
 *   contains "G1_TOGGLE" (watch button tap)       -> first page
 *   contains "G1_AI" (watch button long press)    -> next page
 * (No auto-page in this test app, so toggle = back to the top.)
 * Every other notification is ignored for paging but logged in the
 * phone UI diagnostic (time, app, package, title) so we can see
 * exactly what Mentra delivers. Identical notificationIds are deduped
 * and commands debounced by 250ms.
 *
 * Privacy: this miniapp can see phone notification titles/content
 * (that is how the scroll commands arrive). It only ever displays the
 * last few in its own phone UI diagnostic and sends nothing anywhere.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AppState, Channels, NotificationLogEntry} from "../shared/channels"

/** Dense lens text, as settled in Context Lens v1.0.4. */
const LENS_WIDTH = 46
const LENS_LINES_PER_PAGE = 5
const DEBOUNCE_MS = 250
const MAX_LOG_ENTRIES = 12
const STORAGE_KEYS = {customText: "customText", page: "page"} as const

const SAMPLE_TEXT = `Watch Scroll Test
This is page one of the sample text. If you can read this on your G1 lens, the display half of the chain works. Now press the Next button on your watch. The page should change without you touching the glasses or the phone.

Paragraph two. Mentra does not deliver temple taps to miniapps on these glasses, and double tap belongs to Mentra itself as its screen-off gesture. That is the limitation this test routes around. The watch becomes the remote control instead.

Paragraph three. The chain is simple. A button on the watch triggers a MacroDroid macro on the phone. The macro posts a notification with a special title. This miniapp sees that notification arrive and turns the page on the lens.

Paragraph four. Buttons are not the rotating bezel, and nobody is pretending otherwise. The point of this test is to prove every link after the watch works, before anyone spends money or effort on bezel input.

Paragraph five. If the pages turn reliably, the same trick can drive real apps: paging Context Lens cards, stepping through Astro Assistant pages, or reading a teleprompter script hands-free while your phone stays in your pocket.

Paragraph six. Watch the phone app while you test. Every notification Mentra delivers is listed there with its app, title and time, including the scroll commands. That diagnostic tells us exactly what arrives and how fast.

Paragraph seven. If nothing happens when you press the watch button, check three things. MacroDroid must be allowed to post notifications. Mentra must have notification access in Android settings. And the macro title must match exactly.

Paragraph eight. There may be a short delay between pressing the button and the page turning. A second or so is normal for this route. Repeated rapid presses are debounced so one press cannot skip several pages by accident.

Paragraph nine. You can also paste your own text in the phone app and scroll that instead. That turns this test into a tiny reader for articles, notes or speeches, which is a useful thing in its own right.

Paragraph ten. That is the end of the sample. If you reached this page using only your watch, the chain works end to end. The next step would be wiring the same commands into the apps you use every day. Well done.`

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

function paginate(text: string): string[] {
  const lines = wrapText(text, LENS_WIDTH)
  const pages: string[] = []
  for (let i = 0; i < lines.length; i += LENS_LINES_PER_PAGE) {
    pages.push(lines.slice(i, i + LENS_LINES_PER_PAGE).join("\n"))
  }
  return pages.length > 0 ? pages : [""]
}

type Command = "next" | "prev" | "top" | "toggle" | "ai"

function matchCommand(title: string, content: string): Command | null {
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

  let customText = ""
  let pages = paginate(SAMPLE_TEXT)
  let page = 0
  let notificationCount = 0
  let commandCount = 0
  let recentNotifications: NotificationLogEntry[] = []
  let lastInput: string | null = null
  let lastInputAt: number | null = null
  let lastWatchCommand: Command | null = null
  let lastWatchAt: number | null = null
  let watchNote = ""
  const seenNotificationIds = new Set<string>()
  let lastCommandAt = 0

  function snapshot(): AppState {
    return {
      page,
      pageCount: pages.length,
      usingCustomText: customText.trim().length > 0,
      customText,
      hasNotificationPermission: session.phone.notifications.hasPermission,
      notificationCount,
      commandCount,
      recentNotifications,
      lastInput,
      lastInputAt,
      lastWatchCommand,
      lastWatchAt,
      watchNote,
    }
  }

  function pushState(): void {
    ui.send("state", snapshot())
  }

  function canvas(): {w: number; h: number} {
    const d = session.capabilities?.display
    return {w: d?.width ?? 576, h: d?.height ?? 288}
  }

  function renderLens(): void {
    const {w, h} = canvas()
    let text = pages[page] ?? ""
    // Compact page indicator appended to the last line if it fits.
    const indicator = ` ·${page + 1}/${pages.length}`
    const lines = text.split("\n")
    const last = lines[lines.length - 1] ?? ""
    if (last.length + indicator.length <= LENS_WIDTH) {
      lines[lines.length - 1] = last + indicator
      text = lines.join("\n")
    }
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

  function setPage(next: number): void {
    page = Math.min(Math.max(next, 0), pages.length - 1)
    renderLens()
    pushState()
    void session.storage.set(STORAGE_KEYS.page, String(page)).catch(() => undefined)
  }

  function applyCommand(command: Command): void {
    if (command === "next" || command === "ai") setPage(page + 1)
    else if (command === "prev") setPage(page - 1)
    else setPage(0) // "top" and watch-button tap ("toggle")
  }

  function setText(text: string): void {
    customText = text
    pages = paginate(customText.trim().length > 0 ? customText : SAMPLE_TEXT)
    page = 0
    renderLens()
    pushState()
    void session.storage.set(STORAGE_KEYS.customText, customText).catch(() => undefined)
    void session.storage.set(STORAGE_KEYS.page, "0").catch(() => undefined)
  }

  // ---- notification command bridge -------------------------------------

  session.phone.notifications.on((data) => {
    notificationCount += 1
    const command = matchCommand(data.title ?? "", data.content ?? "")
    let action = "ignored"

    if (command) {
      if (data.notificationId && seenNotificationIds.has(data.notificationId)) {
        action = "duplicate"
      } else {
        if (data.notificationId) seenNotificationIds.add(data.notificationId)
        const now = Date.now()
        if (now - lastCommandAt < DEBOUNCE_MS) {
          action = "debounced"
        } else {
          lastCommandAt = now
          commandCount += 1
          action = command
          lastWatchCommand = command
          lastWatchAt = now
          applyCommand(command)
          watchNote =
            command === "toggle"
              ? "back to first page"
              : `page ${page + 1}/${pages.length}`
        }
      }
    }

    recentNotifications = [
      {
        at: data.timestamp || Date.now(),
        app: data.app ?? "",
        packageName: data.packageName ?? "",
        title: data.title ?? "",
        content: data.content ?? "",
        action,
      },
      ...recentNotifications,
    ].slice(0, MAX_LOG_ENTRIES)
    pushState()
  })

  // ---- glasses input (silent; not relied on) ----------------------------

  session.input.onTouch((data) => {
    lastInput = data.kind
    lastInputAt = Date.now()
    if (data.kind === "swipe_down" || data.kind === "forward_swipe") setPage(page + 1)
    else if (data.kind === "swipe_up" || data.kind === "backward_swipe") setPage(page - 1)
    else pushState()
  })
  session.input.onButtonPress((data) => {
    lastInput = `button_${data.pressType}`
    lastInputAt = Date.now()
    setPage(page + 1)
  })

  // ---- UI commands -------------------------------------------------------

  ui.onOpen(() => pushState())
  ui.on("request-state", () => pushState())
  ui.on("next-page", () => setPage(page + 1))
  ui.on("prev-page", () => setPage(page - 1))
  ui.on("top-page", () => setPage(0))
  ui.on("set-text", ({text}) => setText(text))
  ui.on("use-sample", () => setText(""))
  ui.on("clear-log", () => {
    recentNotifications = []
    pushState()
  })

  // ---- restore -----------------------------------------------------------

  try {
    const stored = await session.storage.getAll()
    const savedText = stored[STORAGE_KEYS.customText]
    if (typeof savedText === "string" && savedText.trim().length > 0) {
      customText = savedText
      pages = paginate(customText)
    }
    const savedPage = Number(stored[STORAGE_KEYS.page])
    if (Number.isFinite(savedPage)) {
      page = Math.min(Math.max(Math.trunc(savedPage), 0), pages.length - 1)
    }
  } catch {
    // First run / unreadable storage: start with the sample text.
  }

  renderLens()
  pushState()
})
