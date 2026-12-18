# Context Lens (Mentra miniapp for Even Realities G1)

Charlie's own take on Mentra's Merge: while you have listening switched
on, Context Lens follows the conversation and every so often puts ONE
card on the lens about the most interesting recent
topic that **expands with information that was not said** — it must
never just repeat or paraphrase what you just heard. Page 1 is the
title plus a **"New:"** added insight; following pages add
background, why it matters, related facts and what to watch next, key
facts/names/dates, or a gentle "worth checking" note if a claim
sounds off. The card's pages **turn by themselves** on the lens,
**15 seconds per page** by default (adjustable in Settings:
10/15/30/60), then the card auto-hides back to a minimal listening
indicator — the lens never
shows a transcript of what it is hearing; that stays in the phone app.
While a card is on the lens, turning your **Galaxy Watch bezel** turns
its pages too (auto-turning pauses for about 30 seconds after a bezel
turn, then carries on).
Cards stay in the phone app only briefly — memory-only,
auto-deleting after 10 minutes by default (see Privacy) — so you
can re-read or share them before they go.

It **never listens by default**. Listening starts only when you tap
Start in the phone app or tap your **Galaxy Watch button** (v1.1.1:
watch tap = start/pause/resume, pausing keeps the session; watch long
press = **Deepen now**; only the open miniapp receives watch commands,
and the phone UI shows the last one). The lens and phone app always
show whether it is listening or paused, and stopping is one tap in
the phone app. Temple taps are not relied on: Mentra may not deliver
them to the miniapp at all on the G1.

## Load it from scratch (Windows, relay route)

This is v1.6.0 of "Context Lens". New in v1.6.0: cards are memory-only and auto-delete on the heard-words retention setting (default 10 minutes; 2 minutes, or Don't keep = deleted as soon as a card leaves the lens), with **Clear cards now**; saved cards from older versions are purged on load. New in v1.5.0: recency — only the last ~90 seconds / ~120 words are used, cards are short (Title + New + max 2 bullets), Fast pace triggers on a 1.8s pause (8-word threshold, min 15s between requests), stale replies are discarded, and cards leave the lens within ~20 seconds, so responses keep up when the news moves on. New in v1.4.0: cards add new information instead of repeating what was heard ("New:" insight first). From v1.3.0: heard words auto-delete (default 10 minutes). It **replaces Context Lens in
place** (same app/package as earlier versions), so your saved Gemini
key and settings on the phone carry over — nothing to re-enter.
New in v1.2.0: **Fast pace** — card on a 2.5s pause in speech (10-word threshold, min 20s between requests), headline + key point on lens page 1, detail and confidence after, stricter no-invented-details prompt. Also **Galaxy Watch button** — tap to start/pause/resume,
long-press for Deepen now (see above). From v1.1.0: **Galaxy Watch bezel paging**. With the G1 Bezel app
open on your watch (and its phone companion installed, as for the
Watch Scroll Test), turning the bezel pages the card on the lens.
Once this version is installed and bezel paging works here, you can
**remove the Watch Scroll Test miniapp from Mentra** — it is no
longer needed. Keep the G1 Bezel watch and phone apps; they are what
sends the bezel turns. From v1.0.4: **more words per lens page** — card pages now
fill the G1's full 5-line display (no separate header/footer lines;
the card title is line 1 and the page indicator rides on the last
line), wrapped wider by default. Settings gains **"Lens text
density"**: Comfortable (~32 words/page), **Dense (~38, default)** or
Maximum (~43) — try Maximum, and if lines get cut off on the
glasses, step down a density. The font size itself can't be changed
on the G1 via Mentra; density is how much text is packed per line.
From v1.0.3: **deeper cards** — roughly 90–140 words each
instead of a short summary — with lens pages that **auto-advance**
hands-free (Settings: "Seconds per card page", 10/15/30/60, default
15); the card disappears after its last page. Paging manually from
the phone app pauses the auto-turn briefly. From v1.0.2: no control
instructions on the lens at all — just `● listening` / `○ paused` or
a card — because temple taps were not delivered by Mentra on the G1;
controls are phone-based (Start/Stop, Deepen now, Show on lens).
From v1.0.1: no transcript/captions on the lens. Phone-UI scrolling
and the "Last glasses input" diagnostic are built in.

**Updating from an earlier version:** stop the relay (Ctrl+C), delete the old
`context-lens` folder on your PC, extract the new zip in its place,
then `bun install` and the relay command below. No need to remove the
app from Mentra or re-enter your key.

First, stop any other relay: in its PowerShell window press **Ctrl+C**,
so only one relay runs at a time.

`bun run release` fails on Windows (Mentra's CLI needs a system `zip`
that Windows doesn't have), and the LAN QR route can be blocked by
firewall/antivirus. Use Mentra's relay instead:

1. Extract `context-lens-v1.1.1-source.zip` in Downloads on your PC.
   It contains one tidy `context-lens` folder.
2. Open PowerShell in that `context-lens` folder — the one with
   `package.json` directly inside it — and run:

   ```powershell
   bun install
   bun x @mentra/cli@dev dev --env prod
   ```

   (Note `bun x` with a space, and the `@dev` tag — plain `@mentra/cli`
   is an older CLI without the `dev` command.)
3. Sign in to Mentra in the browser if asked (same account as the
   Mentra app on your phone). You're probably still signed in from the
   other miniapps, so it may go straight through.
4. It prints a link starting `https://apps.mentraglass.com/open?url=…`.
   Open that link on your Pixel; the miniapp installs into Mentra,
   replacing the old Context Lens. Allow the **microphone** permission
   (transcription needs it) and the **notifications** permission (the
   watch bezel reaches Context Lens as silent notifications from the
   G1 Bezel phone app — without this, bezel turns do nothing).
5. Open Context Lens in Mentra. If you are updating, your Gemini key
   and settings are already there — check the phone UI says
   "v1.1.0 · watch bezel paging" under the title, then skip to step 6.
   On a first install, go to **Settings** in the phone UI and paste
   your free Gemini API key. The **same key as Conversation
   Summary can be reused** — paste it only into the app's Settings on
   your phone, never into chat. Leave the model as
   `gemini-3.5-flash-lite` unless you have a reason to change it.
6. Keep the PowerShell window running while you test. To restart later,
   rerun the same `bun x …` command in the folder.

## Using it

- **Start/Stop listening** — phone button. The lens shows only a
  minimal indicator (`● listening`, `● listening — thinking…` while a
  card is being prepared, or `○ paused`) with no instructions —
  never the words being heard. The transcript is phone-app only.
- A card appears on the lens and its pages **turn by themselves**,
  **15 seconds per page** by default (Settings: "Seconds per card
  page", 10/15/30/60), then it disappears back to the listening
  indicator after the last page. At the default Dense density a
  typical deeper card is about 3–4 pages, so roughly a minute on the
  lens. Paging manually from the
  phone app pauses the auto-turn briefly (that page gets extra time);
  a new card replaces the old one. "Show on lens" from the phone app
  behaves the same way.
- While listening, on a pause in speech (Fast pace default; Normal pace checks every 45 seconds, adjustable 30/45/60/90) it checks whether at least ~10 new words have been
  spoken; if so, it asks Gemini for one card. If nothing is worth
  expanding, no card appears and it quietly keeps listening.
- **Deepen now** (phone button) forces a card check straight away, as
  long as some new speech has been heard.
- **Watch bezel** — while a card is on the lens, turn the Galaxy
  Watch bezel (G1 Bezel app open on the watch) to turn pages forwards
  or back. Auto-turning pauses for about 30 seconds after a bezel
  turn. If no card is showing, a bezel turn does nothing on the lens.
  The phone UI's "Last bezel command" line shows the last turn
  received, the time, a running count, and what it did — handy for
  checking the chain works. Once paging works here, the Watch Scroll
  Test miniapp can be removed from Mentra (keep the G1 Bezel watch
  and phone apps).
- Temple taps: not relied on — Mentra may not deliver them to the
  miniapp on the G1 (in testing, none arrived). Handlers remain in the
  code harmlessly in case that changes, and the phone app's "Last
  glasses input" line shows if any ever arrive. **Double tap remains
  Mentra's screen-off gesture**.
- **Lens text density** (Settings): Comfortable ~32 words/page,
  Dense ~38 (default), Maximum ~43. Card pages use the full 5-line
  display with the title as line 1; saving a new density reflows a
  card currently on the lens straight away. If lines get cut off,
  step down a density.
- Phone UI: listening status, Start/Stop, Deepen now, live transcript
  (phone only),
  card history with word counts (newest first — tap "Show on lens"
  to put one back on the glasses, "Share…" to share it manually), a
  counter of Gemini
  requests sent this session, Settings, and the "Last glasses input"
  and "Last bezel command" diagnostic lines.

## Request-rate maths (free tier)

Each card check is **one Gemini request**. At Fast pace (min 20 seconds between requests)
interval, a solid hour of conversation is at most ~80 requests — and
usually fewer, because checks are skipped when too little new speech
has been heard, and Gemini often replies "nothing worth expanding".
Against a free-tier allowance of roughly 500 requests/day for
Gemini Flash-Lite, that's several hours of listening a day. Deeper
cards use more output tokens per request, but each check is still
just one request, so the request maths is unchanged. The
30-second interval raises the ceiling to ~120/hour; 90 seconds drops
it to ~40/hour. The phone UI counts requests this session so you can
keep an eye on it. If the free-tier limit is hit (429), the app backs
off to double the interval and keeps listening.

## Privacy

- Listening is off until you switch it on, and the state is always
  shown on the lens and in the phone app. It never resumes by itself.
- While listening, chunks of the transcript (the last ~300 words, plus
  the titles of recent cards so topics aren't repeated) are sent to
  Google's Gemini API each time a card is checked, using **your own**
  free-tier API key. Free-tier data-use terms are weaker than paid —
  bear that in mind for sensitive conversations.
- Bezel paging works by reading phone notifications, but only the
  G1 Bezel app's silent command notifications
  (`G1_SCROLL_DOWN` / `G1_SCROLL_UP`) are acted on. Every other
  notification is ignored — never stored, never shown, never sent
  anywhere.
- Nothing is sent while paused. Your API key is stored only on your
  phone, in the app's local storage; it is never bundled with the app
  and never sent back to the phone UI layer.
- Neither transcript nor cards are saved on the phone: both are
  memory-only and auto-delete (default 10 minutes). Clear heard
  words / Clear cards now in the phone app wipe them instantly.
  Sharing a card happens only when you tap Share.

## Limitations

- No speaker labels — the transcript is one stream of whoever is near
  the glasses.
- Cards are only as good as the transcription and the model; treat
  "worth checking" notes as prompts to verify, not verdicts.
- Package name `com.example.context_lens` is a placeholder. Publishing
  at a public HTTPS URL would require renaming it to start with that
  domain reversed (e.g. `alice.github.io` → `io.github.alice.*`). The
  relay/dev install route is exempt from that rule.

## Privacy (v1.6.0)

Heard words are never saved. The phone shows only the last ~2 minutes; words auto-delete after the Settings retention time (default 10 minutes; 2 minutes or don't-keep/clear-after-each-card options), clear on Stop, and can be cleared instantly with **Clear heard words now**. Cards are memory-only too, never saved, and auto-delete on the same setting (on Don't keep, a card is deleted as soon as it leaves the lens); **Clear cards now** wipes them instantly. Any transcript/cards saved by an older version are purged on first load.
