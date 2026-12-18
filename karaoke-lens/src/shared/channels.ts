/**
 * Typed channel registry — single source of truth for messages between the
 * background JSContext (glasses logic) and the UI WebView (phone screen).
 */

export interface SearchResult {
  id: number
  trackName: string
  artistName: string
  albumName: string
  durationSec: number
  synced: boolean
  instrumental: boolean
}

export interface SongInfo {
  title: string
  artist: string
  album: string
  durationSec: number
  source: "lrclib" | "pasted"
  /** True when lines carry real timestamps; false = steady auto-scroll. */
  synced: boolean
}

export interface LyricLine {
  /** Seconds from song start. */
  t: number
  text: string
}

export interface RecentSong {
  id: number
  title: string
  artist: string
  album: string
  /** Unix ms when loaded; the recent auto-deletes 10 minutes later
   *  (rolling, per song). Memory-only — never persisted. */
  addedAt: number
}

export interface AppState {
  searching: boolean
  loadingSong: boolean
  results: SearchResult[]
  song: SongInfo | null
  lines: LyricLine[]
  playing: boolean
  finished: boolean
  /** Index into lines; -1 = intro, before the first line. */
  currentLine: number
  positionSec: number
  /** Sync offset: positive shows lyrics earlier. */
  offsetSec: number
  /** Seconds per line for unsynced lyrics. */
  paceSec: number
  /** Memory-only, each auto-deleting 10 minutes after it was loaded. */
  recents: RecentSong[]
  error: string
  notice: string
  lastInput: string | null
  lastInputAt: number | null
  lastWatchCommand: "next" | "prev" | "top" | "toggle" | "ai" | null
  lastWatchAt: number | null
  watchCount: number
  watchNote: string
  hasNotificationPermission: boolean
}

export interface Channels {
  "request-state": Record<string, never>
  search: {song: string; artist: string}
  "load-result": {id: number}
  "load-pasted": {title: string; text: string}
  play: Record<string, never>
  pause: Record<string, never>
  restart: Record<string, never>
  "next-line": Record<string, never>
  "prev-line": Record<string, never>
  "nudge-offset": {deltaSec: number}
  "set-pace": {paceSec: number}
  "clear-recents": Record<string, never>
  state: AppState
}

declare global {
  // eslint-disable-next-line no-var
  var mentra: import("@mentra/miniapp/ui").MentraTyped<Channels>
}
