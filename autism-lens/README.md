# Autism Lens

Mentra miniapp for Even Realities G1 glasses. Communication support
for a non-autistic wearer talking with autistic people. It listens —
only when you start it — and shows cards on the lens whose first page
puts what the other person may mean or need and one clear calm line
you could say together, for a fast response, with deeper pages after:
why, an alternative phrasing, what to avoid or watch for, a confidence
level and a checking question when unsure.

## How it works

1. Open Autism Lens in Mentra, paste your free Gemini API key in
   Settings (same key as your other lens apps; stored only on your
   phone, entered only in Settings). Optionally add **What helps this
   person** notes in Settings — e.g. prefers direct wording, one
   question at a time, needs a minute to think. Those notes are stored
   only on your phone and sent to Gemini with each card request so
   advice fits this person rather than a stereotype. Clear the box and
   save to remove them.
2. Tap **Start listening** on the phone, or tap your **Galaxy Watch
   button**: watch tap = start/pause/resume (pausing keeps the
   session), watch long press = **Help now** while listening (it never
   starts listening by itself). Only the open miniapp receives watch
   commands; the phone UI shows the last one. The lens shows only a
   listening indicator — no transcript, no tap instructions.
3. On a pause in speech (Fast pace: 1.3s pause, at least 6 new words,
   at most one automatic check every 11s; Normal pace is slower), one
   Gemini request checks the latest ~90 seconds / ~120 words. If the
   exchange already seems clear, no card is shown. **Help now** forces
   a best-effort card straight away.
4. Card on the lens (bezel turns pages; pages also auto-advance,
   default 10s/page, Fast caps a page at 9s, then the card auto-hides).
   Page 1 is the fast page — meaning and line to say together, no
   paging needed to act. Depth follows:

   ```text
   They may mean: A direct answer
   is wanted, not reassurance.
   Say: The plan is: we leave at
   six. Nothing else changes.   ·1/4

   Why:
   Brief, repeated wording may
   point to needing the concrete
   plan, not comfort. A direct
   answer settles it; more hints
   may add load.                ·2/4

   Also could say: We leave at
   six. I will tell you if that
   changes.
   Avoid/watch:
   Vague hints or several
   questions at once.           ·3/4

   Check: Have I understood
   that right?
   Confidence: Medium — wording
   was brief.                   ·4/4
   ```

5. The phone UI shows recent help cards (memory-only, auto-deleting —
   see Privacy), a request counter, and diagnostics: last heard time,
   last decision and why, last Gemini reply snippet, last watch/bezel
   command. **No transcript is shown or stored** — what was heard
   lives only in memory while listening and is cleared when you stop.

## Respectful by design

- It never diagnoses, and never claims to know how someone feels.
  Cards say what someone **may** mean or need, take direct words at
  face value first, and include a checking question when unsure —
  the person themselves is the authority on their own meaning.
- No stereotypes: the prompt forbids "autistic people always/never"
  claims and tells Gemini that the person's own words, and your
  **What helps this person** notes, outweigh any general idea.
  Possible needs (clearer wording, processing time, predictability,
  a direct answer, an interest shared as connection, overload, space)
  are only suggested where the words give some evidence.
- If distress or overload is possible, the suggested line offers a
  pause, space, fewer demands and a simple choice. No manipulation,
  no pressuring, no forced eye contact — a clear no/stop is respected.

## Honest limits

- Cards come from Gemini's reading of a possibly imperfect transcript
  that does not say who spoke. It does not know which speaker is
  autistic and is told not to guess. Treat a card as a possibility to
  check, not a reading of someone's mind — skip anything that does
  not fit the person in front of you.
- The respectful behaviour above is a prompt instruction, not a
  guarantee. Stop listening whenever a conversation should not be
  overheard by an app at all, and consider telling the other person
  you are using it.
- While listening, the latest ~120 words heard (plus your profile
  notes, if set) go to Google Gemini using your key each time a card
  is checked. Nothing is sent while paused. Free-tier Gemini data
  terms apply to what is sent.
- Request maths: Fast pace is at most ~5 requests/minute of solid
  talking (usually far fewer, and clear exchanges still cost the
  check that decided no card was needed). Each check is one request.
  A rate limit (429) backs checks off automatically, Help now
  included. Requests time out after 15 seconds, and a card that
  arrives after the conversation has moved on is dropped rather than
  shown late.

## Install

Mentra → Load Miniapp from URL:

```
https://char1ie72.github.io/Mentra-miniapps/autism-lens/
```

Allow microphone + notifications, paste your Gemini key in Settings.

Package: `io.github.char1ie72.autism_lens` · v1.1.0.
No API key is bundled with this app. Icon is the same placeholder
icon as Wingman/Context Lens (they are identical files).

## Privacy (v1.1.0)

Heard words are never shown or saved. They stay in memory only,
auto-delete after the Settings retention time (default 10 minutes;
2 minutes or don't-keep/clear-after-each-card options), clear on
Stop, and can be cleared instantly with **Clear heard words now**.
Cards are memory-only too, never saved, and auto-delete on the same
setting (on Don't keep, a card is deleted as soon as it leaves the
lens); **Clear cards now** wipes them instantly. Any transcript/cards
saved by an older version under legacy storage keys are purged on
first load. The only things stored on the phone are your Settings:
Gemini key, model, pace/retention/density choices, and your optional
**What helps this person** notes.
