# Fact Check Lens

Mentra miniapp for Even Realities G1 glasses. Listens — only when you
start it — to the news or a conversation, and shows a balanced
fact-check card on the lens: the claim in brief, a verdict, why, and
the other view stated fairly.

## How it works

1. Open Fact Check Lens in Mentra, paste your free Gemini API key in
   Settings (same key as Context Lens; stored only on your phone).
2. Tap **Start listening** on the phone, or tap your **Galaxy Watch
   button** (v1.0.1): watch tap = start/pause/resume (pausing keeps
   the session), watch long press = **Check now**. Only the open
   miniapp receives watch commands; the phone UI shows the last one. The lens shows only a listening indicator.
3. Fast pace (v1.2.0, default): on a pause in speech, if there's
   enough new speech (10+ words), one Gemini request checks the main
   claim just heard — verdict + claim on page 1, why/other view after.
   Minimum 20s between automatic checks. Normal pace in Settings is slower.
   **Check now** forces a check straight away.
4. Card on the lens, e.g.:

   ```
   Verdict: Mostly true
   Claim: ...
   Why: ...
   Other view: ...
   ```

   Verdicts: True / Mostly true / Mixed / Mostly false / False /
   Unverified opinion. Pages auto-advance (default 15s/page), then
   the card auto-hides. Turn your Galaxy Watch bezel to page manually
   (needs the G1 Bezel apps; allow notifications when asked).
5. No checkable claim (chat, music, adverts) = no card. The phone UI
   shows recent checks (memory-only, auto-deleting — see Privacy),
   the recent transcript and a request counter.

## Honest limits

- Precision (v1.2.0): exact claim extraction (numbers/dates kept),
  fact vs opinion vs prediction, confidence on every card, and a hard
  gate — low confidence or opinion/prediction = "Unverified opinion",
  never a firm verdict. Today's date is given to the model.
- **Live web check** (Settings, default off): Google Search grounding.
  NOT available on a free Gemini key for Gemini 3 models — Google
  requires a billing-enabled project (then 5,000 search
  requests/month free, then $14/1,000). If switched on with a free key
  it falls back to knowledge-only for the session. When it works,
  source domains show on the card.
- Without live web check, Gemini knowledge has a cutoff, so breaking
  news may come back unverified. Deliberate — it is told not to guess.
- Neutral by design: disputed claims are attributed and the
  alternative view is stated fairly. Still, treat cards as a prompt
  to check, not gospel — an AI can be confidently wrong.
- Transcript chunks (last ~300 words) go to Google Gemini using your
  key while listening. Nothing is sent while paused.
- Request maths: Fast pace is at most ~180 requests/hour of solid
  talking, usually far fewer. Free tier is roughly 500/day for
  Flash-Lite.

## Install

Mentra → Load Miniapp from URL:

```
https://char1ie72.github.io/Mentra-miniapps/fact-check/
```

Allow microphone + notifications, paste your Gemini key in Settings.

Package: `io.github.char1ie72.fact_check` · v1.4.0.
No API key is bundled with this app.

## Privacy (v1.4.0)

Heard words are never saved. The phone shows only the last ~2 minutes; words auto-delete after the Settings retention time (default 10 minutes; 2 minutes or don't-keep/clear-after-each-card options), clear on Stop, and can be cleared instantly with **Clear heard words now**. Fact-check cards are memory-only too, never saved, and auto-delete on the same setting (on Don't keep, a card is deleted as soon as it leaves the lens); **Clear cards now** wipes them instantly. Any transcript/cards saved by an older version are purged on first load.
