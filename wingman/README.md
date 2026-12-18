# Wingman

Mentra miniapp for Even Realities G1 glasses. Listens — only when you
start it — to a conversation, and shows small cards on the lens to help
you join in: the topic in brief, 2–3 short natural lines you could
actually say, and one useful fact.

## How it works

1. Open Wingman in Mentra, paste your free Gemini API key in Settings
   (same key as your other lens apps; stored only on your phone).
2. Tap **Start listening** on the phone, or tap your **Galaxy Watch
   button** (v1.1.2): watch tap = start/pause/resume (pausing keeps
   the session), watch long press = **More ideas** now. Only the open
   miniapp receives watch commands; the phone UI shows the last one. The lens shows only a listening indicator —
   no transcript, no tap instructions.
3. Every ~40 seconds (Settings: 30/40/45/60), if at least 25 new words
   have been heard, one Gemini request makes a card. **More ideas**
   forces a fresh set of lines straight away.
4. Card on the lens, e.g.:

   ```
   Topic: allotments and slugs
   Say: What finally worked for you, in the end?
   Say: I always lose the battle with the first row.
   Say: The slugs round ours must have a union.
   Know: Copper tape only works while it's clean and dry.
   ```

   A question, an observation, light humour — written to sound like a
   real person, not try-hard. Pages auto-advance (default 15s/page),
   then the card auto-hides. Turn your Galaxy Watch bezel to page
   manually (needs the G1 Bezel apps; allow notifications when asked).
5. Nothing worth adding = no card. If the conversation seems private,
   personal, distressing, medical, financial, or about someone present
   in a sensitive way, Wingman sits it out and shows nothing.
6. The phone UI shows recent suggestion cards (memory-only,
   auto-deleting — see Privacy) and a request counter. **No transcript is shown or stored** — what was heard lives
   only in memory while listening and is cleared when you stop.

## Honest limits

- Suggestions come from Gemini's reading of a possibly imperfect
  transcript; it doesn't know which speaker is you. Treat lines as a
  nudge, not a script — skip anything that doesn't sound like you.
- The sensitivity sit-out is a prompt instruction, not a guarantee.
  Stop listening whenever a conversation shouldn't be overheard by an
  app at all.
- While listening, the last ~500 words heard go to Google Gemini using
  your key each time a card is made. Nothing is sent while paused.
- Request maths: at 40s that's at most ~90 requests/hour of solid
  talking, usually far fewer. Free tier is roughly 500/day for
  Flash-Lite. A rate limit (429) backs the interval off automatically.

## Install

Mentra → Load Miniapp from URL:

```
https://char1ie72.github.io/Mentra-miniapps/wingman/
```

Allow microphone + notifications, paste your Gemini key in Settings.

Package: `io.github.char1ie72.wingman` · v1.3.0.
No API key is bundled with this app.

## Privacy (v1.3.0)

Heard words are never shown or saved. They stay in memory only, auto-delete after the Settings retention time (default 10 minutes; 2 minutes or don't-keep/clear-after-each-card options), clear on Stop, and can be cleared instantly with **Clear heard words now**. Cards are memory-only too, never saved, and auto-delete on the same setting (on Don't keep, a card is deleted as soon as it leaves the lens); **Clear cards now** wipes them instantly. Any transcript/cards saved by an older version are purged on first load.
