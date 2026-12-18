# Karaoke Lens

Karaoke on your Even Realities G1: the current lyric line big on the
lens, the next line below, advancing in time with the song.

## How it works

1. Open Karaoke Lens in Mentra. Search by song and artist on the
   phone (synced-lyrics results are listed first) and load one.
2. Start the music however you normally play it, and tap **Start**
   in the app as the song starts.
3. The lens shows the current line with a ▶, the next line below,
   and the song title at the top. Intro and instrumental gaps show ♪.
4. Turn your Galaxy Watch bezel to nudge a line forward or back if
   it drifts (auto-advance holds briefly). Bezel TOP restarts.
   Watch button: **tap** = play/pause, **long press** = restart from
   the top. Play/pause/restart and line buttons are also in the
   phone UI.
5. If lyrics run early or late, use the ±0.5s timing offset.

Recent songs are kept in memory only for one-tap reloading and each
auto-deletes 10 minutes after it was loaded (v1.0.2; search results
likewise; recents saved by older versions are purged on load). The
current song's lyrics stay loaded, and the pace setting persists.

## Lyrics source

Lyrics are fetched at runtime from **LRCLIB** (lrclib.net), a free,
keyless community lyrics database, for personal use. No lyrics are
bundled in this app or its source, and no API key is needed.

If a song only has plain (unsynced) lyrics, lines auto-scroll at an
adjustable pace (2–8 seconds a line, default 4). You can also paste
your own lyrics, one line per row, as a fallback.

Timing depends on the recording the lyrics were synced to — a
different edit or remaster may drift; the bezel nudge and offset
fix that.

## Permissions

- Notifications: receives Galaxy Watch commands from the G1 Bezel
  phone app — bezel (`G1_SCROLL_DOWN` / `G1_SCROLL_UP` /
  `G1_SCROLL_TOP`) and button (`G1_TOGGLE` tap, `G1_AI` long press).
  Only those command titles are acted on; other notifications are
  ignored and never stored or sent anywhere.
- No microphone, no location, no API key.

## Install

Load in Mentra via **Load Miniapp from URL**:
`https://char1ie72.github.io/Mentra-miniapps/karaoke-lens/`

Anyone with the URL can install it. Updates arrive automatically
from the same URL; reopen the app to pick them up.
