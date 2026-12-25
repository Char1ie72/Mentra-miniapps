/**
 * Handpan Lens — background JSContext entry point (v1.1.0).
 *
 * Numbered handpan tablature (1–8 around the rim, 9 = centre ding)
 * on the G1 lens. Per Charlie's feedback on 25 Dec 2026 there is NO
 * listening for notes and no calibration: the whole piece is shown
 * in one go, phrases grouped in fours across the 5-line display.
 * Pieces longer than one screen page with the watch bezel.
 *
 * Controls: bezel (G1_SCROLL_DOWN/UP) = next/previous page;
 * watch button tap (G1_TOGGLE) = next piece; watch long press
 * (G1_AI) and G1_SCROLL_TOP = back to page 1 of the piece. Phone UI
 * has the library plus piece/page buttons. Temple taps are not
 * delivered to miniapps on Charlie's G1, so nothing relies on them
 * and no tap instructions appear on the lens.
 *
 * Privacy: no microphone permission, nothing recorded, no network,
 * no API key. Only the selected piece and settings are stored, on
 * the phone. The v1.0.0 calibration storage is deleted on first run.
 */

import {registerMiniapp, type UIModule} from "@mentra/miniapp/background"
import "../shared/channels"
import type {AppState, Channels, Settings} from "../shared/channels"
import {
  PIECES,
  clampPage,
  findPiece,
  lensLines,
  pageCount,
  stepPieceIndex,
} from "../shared/music"

const STORAGE_KEY = "handpan-lens-v2"
const LEGACY_STORAGE_KEY = "handpan-lens-v1"
const WATCH_DEBOUNCE_MS = 250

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

  let pieceId = PIECES[0].id
  let page = 0
  let settings: Settings = {autoPage: false, autoPageSec: 12}
  let message = ""
  let messageTimer: ReturnType<typeof setTimeout> | null = null
  let autoPageTimer: ReturnType<typeof setInterval> | null = null
  let lastInput: string | null = null
  let lastWatchCommand: string | null = null
  let watchCount = 0
  const seenNotificationIds = new Set<string>()
  let lastWatchCommandAt = 0
  let lastLensText = ""

  const piece = () => findPiece(pieceId)

  function snapshot(): AppState {
    return {
      pieceId,
      page,
      pageCount: pageCount(piece()),
      settings: {...settings},
      message,
      diagnostics: {
        lastInput,
        lastWatchCommand,
        watchCount,
        hasNotificationPermission: session.phone.notifications.hasPermission,
      },
    }
  }

  function pushState(): void {
    ui.send("state", snapshot())
  }

  function renderLens(): void {
    const text = lensLines(piece(), page).join("\n")
    if (text === lastLensText) return
    lastLensText = text
    const d = session.capabilities?.display
    void session.display.render([
      {
        type: "text",
        id: "body",
        box: {x: 0, y: 0, w: d?.width ?? 576, h: d?.height ?? 288},
        text,
        style: {overflow: "ellipsis", breakMode: "word"},
      },
    ])
  }

  function refresh(): void {
    pushState()
    renderLens()
  }

  function showMessage(text: string): void {
    message = text
    if (messageTimer) clearTimeout(messageTimer)
    messageTimer = null
    if (text) {
      messageTimer = setTimeout(() => {
        message = ""
        pushState()
      }, 3500)
    }
  }

  // ---- persistence (selected piece + settings only, on the phone) -------------

  async function loadStored(): Promise<void> {
    try {
      // v1.0.0 stored calibration pitches; listening is gone, so purge it.
      await session.storage.delete(LEGACY_STORAGE_KEY).catch(() => {})
      const raw = await session.storage.get(STORAGE_KEY)
      if (raw) {
        const stored = JSON.parse(raw) as {
          pieceId?: string
          settings?: Partial<Settings>
        }
        if (stored.pieceId && PIECES.some((p) => p.id === stored.pieceId)) {
          pieceId = stored.pieceId
        }
        if (stored.settings) settings = {...settings, ...stored.settings}
      }
    } catch {
      // A corrupt stored value must not stop the app opening.
    }
    page = clampPage(piece(), page)
    restartAutoPage()
    refresh()
  }

  function saveStored(): void {
    void session.storage
      .set(STORAGE_KEY, JSON.stringify({pieceId, settings}))
      .catch(() => {})
  }

  // ---- navigation ----------------------------------------------------------------

  function selectPiece(id: string): void {
    pieceId = findPiece(id).id
    page = 0
    saveStored()
    showMessage(piece().title)
    restartAutoPage()
    refresh()
  }

  function stepPiece(delta: 1 | -1): void {
    selectPiece(PIECES[stepPieceIndex(pieceId, delta)].id)
  }

  function stepPage(delta: 1 | -1): void {
    const next = clampPage(piece(), page + delta)
    if (next === page) {
      showMessage(
        delta > 0 ? "Last page — watch tap for next piece" : "First page",
      )
      refresh()
      return
    }
    page = next
    restartAutoPage()
    refresh()
  }

  function restart(): void {
    page = 0
    showMessage("Back to the start")
    restartAutoPage()
    refresh()
  }

  // ---- auto-page (off by default; Charlie wants it all in one go) ----------------

  function restartAutoPage(): void {
    if (autoPageTimer) clearInterval(autoPageTimer)
    autoPageTimer = null
    if (!settings.autoPage || pageCount(piece()) < 2) return
    const sec = Math.min(60, Math.max(4, settings.autoPageSec || 12))
    autoPageTimer = setInterval(() => {
      page = page + 1 >= pageCount(piece()) ? 0 : page + 1
      refresh()
    }, sec * 1000)
  }

  // ---- watch bridge (bezel + button, via phone notifications) --------------------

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
    watchCount += 1
    lastWatchCommand = command

    if (command === "toggle") stepPiece(1)
    else if (command === "ai" || command === "top") restart()
    else stepPage(command === "next" ? 1 : -1)
  })

  // ---- glasses input (diagnostic only; never relied on) ----------------------------

  session.input.onTouch((data) => {
    lastInput = data.kind
    pushState()
  })

  session.input.onButtonPress((data) => {
    lastInput = data.pressType === "long" ? "button_long" : "button_short"
    pushState()
  })

  // ---- phone UI commands -------------------------------------------------------------

  ui.onOpen(() => pushState())
  ui.on("request-state", () => pushState())
  ui.on("select-piece", (data) => selectPiece(data.pieceId))
  ui.on("next-piece", () => stepPiece(1))
  ui.on("prev-piece", () => stepPiece(-1))
  ui.on("next-page", () => stepPage(1))
  ui.on("prev-page", () => stepPage(-1))
  ui.on("restart", () => restart())
  ui.on("update-settings", (data) => {
    settings = {...settings, ...data}
    saveStored()
    restartAutoPage()
    refresh()
  })

  void loadStored()
  refresh()
})
