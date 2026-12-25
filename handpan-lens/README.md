# Handpan Lens

Numbered handpan tablature on Even Realities G1 glasses via Mentra.
Notes **1–8** are the numbered tone fields around the rim; **9 is the
centre ding** (unnumbered on the pan — you can rename it in Settings).

The lens shows the piece transcript-style: notes already played, the
big current note (`▶ 7 ◀`), and what's coming next. After a one-off
calibration the app listens through the glasses microphone and
advances only when it hears the correct note. A wrong note shows
"Heard 4 — need 7" and holds position.

## Library

14 original pieces written for this app (no copied tablature):
7 relaxing (First Light, Still Water, Evening Garden, Moonrise,
Slow Tide, Night Garden, Long Breath) and 7 modern (First Groove,
City Rain, Neon River, Pulse Wave, Glass Steps, Orbit, Skyline),
including beginner 8-note loops. Difficulty and tempo feel are shown
in the phone library. Loop mode repeats a piece until you stop.

## First use — calibrate

1. Open Handpan Lens in Mentra, allow microphone + notifications.
2. On the phone, tap **Calibrate my handpan**.
3. The lens/phone prompts "Play note 1", then 2 … 9 (9 = centre ding).
   Strike each note once and let it ring.
4. When all 9 are calibrated, pick a piece and press **Start**
   (phone, or tap the G1 Bezel watch button).

Calibration pitches are saved on the phone only. Recalibrate any
single note with its **Strike to set** button, or type a frequency in
Hz manually in the calibration grid.

## Controls

- **Phone:** Start/Stop, Restart, Back/Next note, library, settings.
- **Watch button tap (G1_TOGGLE):** start/stop listening.
- **Watch long press (G1_AI):** restart the piece.
- **Bezel (G1_SCROLL_DOWN/UP):** next/previous piece. In **manual
  mode** the bezel steps forward/back a note instead.
- No temple taps (Mentra doesn't deliver them on the G1).

## Manual mode

Settings → **Manual mode** turns listening off entirely: the bezel
(or phone Next/Back) advances the tablature. Useful for silent
practice, and the fallback if the glasses audio arrives in a
compressed format (see below).

## Privacy

Listening runs only between explicit Start and Stop and never resumes
by itself. Audio is analysed on the phone for pitch only — never
recorded, saved or sent anywhere. No API key, no network. The only
stored data is calibration pitches and settings, on the phone.

## Honest limits (v1.0.0, not yet tested on real glasses)

- Mentra mic audio may arrive as **LC3** rather than PCM depending on
  the phone's mic mode. Pitch detection needs PCM; if the audio is
  compressed the app says so in Diagnostics and stays in manual mode
  rather than pretending to listen.
- Handpan fields ring with strong overtones and neighbouring fields
  resonate sympathetically, so matching allows harmonic detections
  with a penalty and requires a fresh strike (onset) per note —
  repeated notes need repeated strikes. Sensitivity is adjustable.
- If a note won't advance, open **Diagnostics** on the phone and
  screenshot it: audio format, sample rate, mic level, last pitch in
  Hz, matched note and confidence settle where it's stuck.

## Publishing

Package `io.github.char1ie72.handpan_lens`, hosted at
`https://char1ie72.github.io/Mentra-miniapps/handpan-lens/` once the
updated `publish.yml` (which also adds Overhead Lens) is pasted into
the repo workflow by Charlie — the Muse GitHub App cannot write
workflow files. Load in Mentra via **Load Miniapp from URL**.
