# Overhead Lens

Mentra miniapp for Even Realities G1 glasses: aircraft that might pass
overhead soon, one per lens page.

```
Ryanair 737-800
Overhead in 4 min
Passes 0.8 mi N
31,000 ft - 512 mph
RYR1234 EI-XXX
```

- Package: `io.github.char1ie72.overhead_lens`, version 1.0.0
- Install URL (once published):
  `https://char1ie72.github.io/Mentra-miniapps/overhead-lens/`
- No API key needed. Data: the free adsb.lol feed
  (`https://api.adsb.lol/v2/point/{lat}/{lon}/52`, ~60-mile radius),
  polled every 15 seconds while running.

## Controls

- **Start/Stop**: phone button, or tap the Galaxy Watch G1 Bezel button
  (`G1_TOGGLE`). The app never starts by itself; GPS and polling run
  only between Start and Stop.
- **Refresh now**: watch long press (`G1_AI`), or the phone button.
- **Paging**: rotating bezel (`G1_SCROLL_DOWN` / `G1_SCROLL_UP` /
  `G1_SCROLL_TOP`). The lens returns to the soonest aircraft after
  15 seconds, or at once when a new sooner aircraft appears.
- No temple taps are used (Mentra does not deliver them on the G1).

"Overhead soon" = predicted closest approach within 3 miles in the
next 10 minutes, soonest first. Prediction is straight-line from the
aircraft's current position, track and ground speed — aircraft turn,
climb and descend, so times are a heads-up, not a promise. If nothing
is overhead soon, the lens says so and shows the nearest nearby
aircraft.

## Privacy

While running, your position — rounded to about a kilometre — is sent
to `api.adsb.lol` every 15 seconds to fetch nearby aircraft. GPS is
off when stopped. Nothing is saved: no history, no stored list, and
Stop clears the current list.

## Install (once published)

1. Open **Mentra** on your phone.
2. Choose **Load Miniapp from URL**.
3. Paste the install URL above and tap **Load Miniapp**.
4. Allow **location** and **notifications** when asked (notifications
   are how the watch bezel/button commands reach the app; Mentra's own
   notification access must also be on in Android settings).
5. Open Overhead Lens and press **Start** on the phone, or tap the
   watch button.

Updates arrive automatically from the same URL — just reopen the app.

## Development

- `bun install`, `bun run typecheck`, `bun test` (CPA worked examples
  in `tests/flight.test.ts`, synthetic coordinates only),
  `bun run build`, `bun x @mentra/cli@dev pack`.
- Source is staged for publishing in
  `~/workspace/goals/watch-scroll-for-g1-glasses/published-repo/overhead-lens/`
  (icon as `icon.png.b64`, per repo convention) and deploys via the
  `Char1ie72/Mentra-miniapps` GitHub Pages workflow once the source is
  pushed and the updated `publish.yml` (with `overhead-lens` added to
  the app list) is pasted into the repo.
