# Conversation Summary — Mentra miniapp (v0.3.1)

A Mentra miniapp for display glasses (built/tested against the Even Realities
G1 profile): it listens to a conversation, transcribes it, and when you end
the conversation it asks Google Gemini for an AI overview — summary, key
points, decisions, action items, names and dates — shown in short pages on
the lens and in full on the phone.

Built with the Mentra Miniapp SDK (`@mentra/miniapp` 0.3.0-dev.0, beta) as a
two-layer miniapp: background JSContext (`src/background/index.ts`) owns the
glasses logic; the React phone UI (`src/ui/App.tsx`) sends commands over the
typed channel bus (`src/shared/channels.ts`).

## What it does

- **Start/pause** from the phone UI or your **Galaxy Watch button**
  (v0.2.1; only the open miniapp receives watch commands, and the
  phone UI shows the last one):
  - Watch button tap: start / pause / resume — pausing keeps the
    transcript and never ends or summarises the conversation, so an
    accidental tap can't finish a long recording. Ending is still
    **End & summarise** on the phone.
  - Watch button long press: summarise so far — an interim summary on
    the lens (bezel pages it) while the conversation continues.
  - Temple touchpad, if Mentra delivers it, mirrors the watch button;
    swipes page the summary (double tap is Mentra's screen-off
    gesture and is intentionally unused).
- **Galaxy Watch bezel paging** (v0.2.0): while the summary is on the
  lens, turning the watch bezel pages it (G1 Bezel phone companion posts
  silent `G1_SCROLL_DOWN` / `G1_SCROLL_UP` / `G1_SCROLL_TOP`
  notifications; only those command titles are acted on — other
  notifications are ignored, never stored or sent anywhere). The phone
  UI shows the last bezel command, count and notification permission
  status. With no summary showing, a bezel turn only updates that
  diagnostic.
- While listening, the lens shows status and line count only — never
  the transcript; the phone shows the live transcript with timestamps.
- On end, the transcript is sent to Gemini (`gemini-3.5-flash-lite` by
  default, editable in Settings) and the overview is paged on the lens
  (~38 characters × 6 lines per page) and shown in full on the phone with
  Copy / Share.
- Heard words are **memory-only** (v0.3.0): never saved on the phone,
  never pruned mid-session however long the conversation, and
  auto-deleted after you end it — 10 minutes by default, 2 minutes, or
  "Don't keep" (deleted right after the summary is made, or on ending
  without one) in Settings. Pausing and watch long-press interim
  summaries never delete them; starting a new session clears the old
  transcript; "Clear heard words now" clears them immediately.
  Summary cards (final and interim) are memory-only too (v0.3.1) and
  auto-delete on the same retention setting, rolling from when each
  was made — "Don't keep" gives a summary 2 minutes to read/copy/share
  first, and "Clear summary now" deletes them immediately. Only the
  model, retention setting and API key persist (`session.storage`);
  any transcript or summary an old version saved is purged on load
  and never restored. Errors
  (missing key, rate limit, bad key/model, timeout) keep the heard
  words until the auto-delete time and offer "Summarise again".

## Setup (first use)

1. Load the miniapp onto the phone (see "Running it" below) and open it in
   the Mentra app. Allow the microphone permission when asked, and allow
   notification access if you want Galaxy Watch bezel paging (optional —
   the summary still works without it).
2. In **Settings** in the miniapp, paste your free Gemini API key
   (from https://aistudio.google.com/apikey — a dedicated key for this app
   is a good idea) and tap **Save settings**. The key is stored only on the
   phone; it is never bundled with the app and never sent back to the UI
   layer. Leaving the key field blank on later saves keeps the stored key.
3. Tap **Start listening** (or tap the watch button), have the
   conversation, then **End & summarise** on the phone.

## Running it

Prerequisites: Bun, the Mentra app on the phone signed in with the G1s
connected.

```bash
cd conversation-summary
bun install
bun run typecheck   # tsc --noEmit
bun run build       # two-layer bundle into dist/
bun run pack        # production build + build/<package>-<version>.zip
```

### Try it on the phone (local dev / release QR)

With the CLI version pinned in this project (`@mentra/miniapp-cli`
0.1.0-dev.0), loading is over your local network — no Mentra account
sign-in step in the CLI:

```bash
bun run dev       # dev server + QR code (hot reload)
# or
bun run release   # serves the packed production build + QR code
```

Then, with the phone on the **same Wi-Fi** as the computer running the
command: Mentra app → **Settings → Developer settings → Mini App
Development → Scan Mini App QR Code**, scan the QR in the terminal, and
install. Note this computer must be reachable from the phone's Wi-Fi; a
cloud VM will not be, so run these commands on a computer on the same
network as the phone (the project folder can simply be copied there).

### If the phone can't reach the computer (firewall / AVG / Wi-Fi isolation)

Use Mentra's dev relay instead — it needs no inbound connection to the
computer, so Windows Firewall / AVG / router isolation don't matter.
Verified 2026-12-16 against the published packages: the relay CLI is
still on the npm `dev` tag, so the `@dev` below is required (plain
`@mentra/cli` is the old CLI and has no `dev` command):

```bash
bunx @mentra/cli@dev dev --env prod
```

First run signs you in to Mentra in the browser — use the same account
as the Mentra app on the phone. It prints "Open it on your phone, from
any network: https://apps.mentraglass.com/open?url=…"; open that link on
the phone (only your Mentra account can reach it) and the miniapp
installs. Keep the command running while you test.

### Publishing later (HTTPS hosting)

Per the Mentra docs, a published miniapp is a folder of files hosted at an
HTTPS URL; the Mentra app installs and updates from that URL. Before that:

- **Package name must match the hosting domain**: it must start with the
  reversed registrable domain plus at least one more part (e.g. served from
  `alice.github.io` → `io.github.alice.*`; `notes.example.com` →
  `com.example.*`). `com.mentra.*` is reserved for Mentra's own domain.
  This prototype's `com.example.conversation_summary` is a placeholder and
  must be changed to match whatever domain actually hosts it, or the app
  will refuse to install ("This miniapp's name doesn't match its website").
  Local dev/release QR installs are not subject to this check.
- Upload the contents of `build/` to any static HTTPS host (GitHub Pages,
  Cloudflare Pages/R2, S3, …). With the newer CLI, `pack` also writes a
  hosted `miniapp.json` naming the ZIP and its SHA-256; upload the ZIP
  first and `miniapp.json` last.
- Anyone with the URL can install it (via
  `https://apps.mentraglass.com/open?url=<miniapp URL>`, pasting the URL
  into "Add a miniapp", or scanning a QR of it).

Nothing has been hosted or published for this prototype.

## Privacy

- While listening, speech is transcribed by Mentra's transcription service
  (the SDK's `session.transcription`); this app only receives the text.
- The transcript stays in memory on the phone until you end the
  conversation (or ask for an interim summary). At that point it is
  sent to **Google's Gemini API** using your own API key, on
  the **free tier** unless you enable billing on that key's project. Check
  Google's free-tier data-use terms before summarising sensitive
  conversations.
- Phone notifications are read only to match Galaxy Watch bezel command
  titles (`G1_SCROLL_DOWN` / `G1_SCROLL_UP` / `G1_SCROLL_TOP`); every
  other notification is ignored and never stored, shown or sent anywhere.
- The API key, model and retention setting are stored locally on the
  phone in the miniapp's `session.storage` namespace; heard words and
  summary cards are never stored and auto-delete (see above). "Clear
  heard words now" / "Clear summary now" wipe them immediately;
  "Clear transcript & summary" wipes both (the key stays until you
  replace it).
- Be considerate: tell people you're transcribing a conversation with
  them.

## Limitations / known uncertainties (v1 prototype)

- Mentra Miniapp SDK is **beta**; APIs may change. The installed SDK
  (0.3.0-dev.0) is slightly behind the online docs (e.g. no transcription
  `processing`/`onIntent` options in the shipped types), so this code uses
  only what the installed types expose.
- Not yet tested on real glasses/phone — verified by typecheck, build and
  pack only. Button/touch event delivery on the G1, lens text sizing
  (38×6 paging is an estimate from the 576×288 default canvas; the app
  reads `session.capabilities.display` for the real size), and background
  `fetch` (the host polyfill provides it per the SDK docs) all need a
  first on-device run to confirm.
- One conversation at a time; summary cards and the transcript are
  memory-only until they auto-delete (see above). No
  speaker diarisation labels in v1 (transcription is
  auto-language-detect; final lines are timestamped).
- Very long conversations are sent to Gemini in one request; free-tier
  rate/token limits may reject extremely long transcripts (the error is
  shown and the transcript kept until its auto-delete time).
- The icon is the scaffold's 1×1 placeholder PNG.
