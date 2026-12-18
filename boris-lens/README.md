# Boris Lens

Ask a question out loud, get a brief answer on your Even Realities G1 lens.

**Honest framing:** this is not literally Boris the agent — Boris has no
API endpoint a miniapp can call. Answers come from Google Gemini with a
Boris persona prompt (warm, direct, British English, lens-brief), using
your own free Gemini key. It has no access to your email, calendar,
messages or memory. For those, ask the real Boris in the Muse app.

## How it works

1. Open Boris Lens in Mentra, paste your free Gemini key in Settings
   (same key as Context Lens; stored only on the phone).
2. Tap **Start listening** on the phone. It never listens by itself.
3. Say "Hey Boris" then ask your question out loud, then pause. Other conversation is ignored. After an answer you have ~20 seconds to ask a follow-up without the wake word. (Wake word can be switched off in Settings. Note: "Hey Boris" cannot launch the app while it is closed — open it and tap Start first.)
   The pause sends the question (one Gemini request).
4. The answer appears on the lens, pages auto-advancing, then
   auto-hides. Turn your Galaxy Watch bezel to page manually.
5. Follow-ups keep context: "and in miles?" works.
6. Tap **Stop listening** when done. Nothing is sent while paused.

Watch button (G1 Bezel companion): **tap** = start/pause listening
(the "Hey Boris" wake gate still applies while listening); **long
press** = ask now — the next thing you say is taken as the question
with no wake phrase (it starts listening first if paused), or, if a
question is already collected, it is answered straight away instead
of waiting for the speech pause.

You can also type a question in the phone UI.

## Settings

- Gemini API key (password field, phone-only) and model
  (default `gemini-3.5-flash-lite`).
- Seconds per answer page (10/15/30/60, default 15).
- Wake word required (default) or off.
- Keep questions & answers for: 10 minutes then auto-delete
  (default), 2 minutes, or don't keep — clear shortly after each
  answer has been shown.
- Lens text density (Comfortable/Dense/Maximum, Dense default).

## Privacy (v1.2.0)

Questions, plus the last few exchanges still within the retention
time for follow-up context, are sent to Google Gemini using your
key. Q&A history is kept in memory only — never saved — and
auto-deletes after the Settings retention time (default 10
minutes; 2 minutes or don't-keep options), and can be cleared
instantly with **Clear Q&A now**. Any history saved by an older
version is purged on first load and never restored; your API key
and other settings carry over. Watch commands arrive as silent
notifications from the G1 Bezel companion — `G1_SCROLL_DOWN` /
`G1_SCROLL_UP` (bezel paging), `G1_TOGGLE` (button tap) and
`G1_AI` (button long press); other notifications are ignored and
never stored.

## Install

Mentra → Load Miniapp from URL:

```
https://char1ie72.github.io/Mentra-miniapps/boris-lens/
```

Allow microphone and notifications when asked.

Published 17 December 2026. Anyone with the URL can install it; no API
key or secrets are included.
