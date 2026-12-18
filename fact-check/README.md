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
3. Every 45 seconds (Settings: 30/45/60/90), if there's enough new
   speech, one Gemini request checks the main claim just heard.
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
   keeps the check history, transcript and a request counter.

## Honest limits

- Gemini has **no live browsing** here and its knowledge has a cutoff,
  so breaking news and today's figures may come back "Unverified
  opinion" rather than a firm verdict. That's deliberate — it is told
  not to guess.
- Neutral by design: disputed claims are attributed and the
  alternative view is stated fairly. Still, treat cards as a prompt
  to check, not gospel — an AI can be confidently wrong.
- Transcript chunks (last ~800 words) go to Google Gemini using your
  key while listening. Nothing is sent while paused.
- Request maths: at 45s that's at most ~80 requests/hour of solid
  talking, usually far fewer. Free tier is roughly 500/day for
  Flash-Lite.

## Install

Mentra → Load Miniapp from URL:

```
https://char1ie72.github.io/Mentra-miniapps/fact-check/
```

Allow microphone + notifications, paste your Gemini key in Settings.

Package: `io.github.char1ie72.fact_check` · v1.0.1.
No API key is bundled with this app.
