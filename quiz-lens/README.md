# Quiz Lens v1.0.0

Fast quiz answers on your Even Realities G1 lens. Listens to quiz
questions face to face or on the TV and shows the answer as quickly
as it can.

## Install (after the publish paste)

In Mentra → **Load Miniapp from URL** → paste:

```
https://char1ie72.github.io/Mentra-miniapps/quiz-lens/
```

Allow microphone and notifications when asked. A brand-new app URL
can show a 404 for a minute or two while GitHub publishes — wait,
don't re-paste; Boris checks it's live before sending the link.

Then open Quiz Lens, go to **Settings**, and paste your free Gemini
API key (the same key as your other lens apps). The key is stored
only on your phone.

## Use

- **Watch tap** (or phone Start): start/pause listening. It never
  starts or resumes by itself.
- **Watch long press**: Answer now — forces an answer from the
  latest heard words, while listening.
- **Bezel**: pages only if a long answer spills over one screen.
- A question ending in "?" or with all four options read out is
  answered immediately, without waiting for a pause. Otherwise it
  answers after a short pause (0.7s default; Settings has Fastest
  0.5s / Steadier 1.0s if options get cut off).
- The lens shows "● Thinking…" the moment a question is spotted,
  then the answer big, a short echo of the question underneath, and
  "~ likely" / "~ guess" only when it isn't sure. Answers stay
  about 20 seconds, then the listening indicator returns. A new
  question replaces the old answer straight away.
- Multiple-choice options read aloud (A/B/C/D) are captured; the
  answer names the letter and the option, e.g. "B — Helium".

## Speed, honestly

Expect the answer a second or two after the question ends. Speech
recognition plus the Gemini round trip cannot be literally
instant. The phone screen shows the last answer time in
milliseconds (question detected → answer shown), the last heard
words, last question, last answer and last error, so one screenshot
shows where any delay is.

## Privacy — nothing saved

Heard words, questions and answers live in memory only. They
auto-delete after 10 minutes by default (2 minutes / Don't keep in
Settings) and clear when you press Stop. Only the detected question
(plus any options heard) is sent to Google Gemini per answer, using
your key — one request per question, counted on the phone screen.
Nothing is sent while paused.
