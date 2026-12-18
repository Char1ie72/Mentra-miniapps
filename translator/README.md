# Translator (Mentra miniapp for Even Realities G1)

Auto-detect live translator. Press **Start listening** in the phone UI and
whatever language the other person speaks is detected automatically and
shown in English on the lens — no source language to tick in advance
(the official Even translator's annoyance), and **no API key**.

Install (published): https://char1ie72.github.io/Mentra-miniapps/translator/
— in Mentra, **Load Miniapp from URL** and paste that address.

## How it works

- Explicit Start/Stop in the phone UI only; never listens by default,
  never auto-resumes. Lens shows only a listening/paused indicator.
- Uses Mentra's translation module, `session.translation.to("en-US")`:
  any source language → target, with Mentra detecting the source. Speech
  already in the target language is ignored.
- Interim translation updates live on the lens while the person speaks;
  the finished translation stays for 15s per page (Settings: 10/15/30/60),
  pages auto-advancing, then auto-hides. Small "Spanish → English" label
  on line 1; original speech is never on the lens (phone history only).
- Full 5-line wall, dense 46-char wrap by default (Settings density:
  Comfortable 38 / Dense 46 / Maximum 52).
- Galaxy Watch bezel paging via the G1 Bezel companion's silent
  `G1_SCROLL_DOWN` / `G1_SCROLL_UP` notifications (same bridge as Context
  Lens). Watch button: tap (`G1_TOGGLE`) = start/pause listening, long
  press (`G1_AI`) = show the last translation again. Other notifications
  are ignored, never stored.
- Phone UI: Start/Stop, live interim, translation history (newest first,
  Show on lens / Share), Clear now, Settings (target language, seconds
  per page, density, pace, keep-translations-for), translation counter,
  last-input / last-bezel diagnostics.
- Temple taps are not delivered to miniapps on the G1, so nothing relies
  on them and no tap instructions appear on the lens.

## Cost / requests

None of Charlie's: no Gemini key, no per-request billing. Translation is
done by Mentra's cloud while listening is on, so there is no request
maths to watch — the counter in the phone UI is just a session tally.

## Privacy

Speech is transcribed/translated by Mentra's cloud only while listening
is switched on. This app sends nothing anywhere itself. Translation
history (translations + originals, last 100) is memory-only, never
saved, and auto-deletes after the retention setting (default 10
minutes; 2 minutes, or Don't keep — not added to history, held only
briefly after leaving the lens for a watch long-press re-show, then
deleted). Any history saved by an old version is purged on load, and
Clear now deletes everything held straight away. Sharing is manual
only.

## Develop / publish

```powershell
cd translator
bun install
bun run typecheck
bun x @mentra/cli@dev pack
```

Published from the `Char1ie72/Mentra-miniapps` repo: source lives in
`translator/` there (icon as `icon.png.b64`, decoded in CI), the GitHub
Actions workflow packs every app and deploys GitHub Pages. Package name
`io.github.char1ie72.translator` matches the `char1ie72.github.io`
domain, as Mentra requires.
