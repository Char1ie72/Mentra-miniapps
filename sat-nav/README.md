# Sat Nav (Mentra miniapp for Even Realities G1)

Driving directions on the glasses lens: **one instruction at a time** —
big arrow and distance ("→ 200 yd"), the turn ("Turn right onto Oxney
Road"), and a small footer with ETA, miles left and your speed. Set
everything up on the phone before you drive; while moving there is
nothing to tap.

Install (published): https://char1ie72.github.io/Mentra-miniapps/sat-nav/
— in Mentra, **Load Miniapp from URL** and paste that address.

## ⚠ Safety first

- **Set your destination before driving. Never type, tap or read the
  phone screen while moving.** The phone UI locks search/destination
  changes while navigating for exactly this reason.
- This is an aid, not a replacement for road signs, markings and your
  own attention. If an instruction disagrees with the road in front of
  you, the road wins.
- No live traffic, no lane guidance, no speed-limit display. Times are
  estimates and GPS can lag or drift, especially in towns.

## How to use

1. Parked, open Sat Nav on the phone. Search a place, street or
   postcode (Search button), or pick a favourite/recent place, and tap
   **Go here**. Star ☆ places to keep them as favourites.
2. Check the route summary (miles, time, ETA) and the turn list.
3. Tap **Start navigation** as you set off. The lens shows the next
   turn counting down in yards under 0.3 miles, then miles.
4. Turn your **Galaxy Watch bezel** to preview the next/previous turn
   on the lens (marked "preview"); it returns to the current turn by
   itself after 10 seconds. Bezel top returns immediately. Watch
   button: **tap** = start/stop navigation — only when a route is
   already planned on the phone, it never starts a search from the
   watch — and **long press** = repeat the current instruction.
5. Miss a turn and it re-routes automatically ("Re-routing…"), at most
   every 20 seconds. **Stop navigation** on the phone when parked;
   arrival shows "⚑ Arrived" on the lens.

Temple taps are not delivered to miniapps on the G1, so nothing relies
on them and no tap instructions appear on the lens.

## How it works / limits

- Place search: OpenStreetMap **Nominatim** (UK-biased, biased around
  your GPS). Routing: the public **OSRM** demo server, driving profile.
  Both keyless, no API key. The OSRM demo server is a free fair-use
  service — fine for personal trips, not guaranteed uptime; if routing
  fails the lens keeps the last instruction and the phone shows the
  error.
- Position, heading and speed come from the **phone's GPS** (speed is
  worked out from successive fixes and smoothed). Keep the phone where
  it can see the sky; "GPS signal lost" shows after 30 s without a fix.
- Turn countdown is distance to the manoeuvre point, so on very twisty
  roads it can read a little short. Roundabouts name the exit number.
- © OpenStreetMap contributors · Routing by OSRM.

## Privacy

Your GPS coordinates are sent **only** to Nominatim (when you search)
and OSRM (when you plan, start or re-route) — that's how search bias
and directions work. Favourites are stored on the phone only and kept
until removed; recent places, search results and the current
destination are memory-only (v1.0.3) — recents/results auto-delete
after 10 minutes, and recents/destination saved by older versions are
purged on load. Location is subscribed only
while navigating, plus a one-shot fix for search/route start. Nothing
else is stored or sent anywhere. The watch bridge reads only
the G1_SCROLL_* / G1_TOGGLE / G1_AI command notifications; all other
notifications are ignored and never stored.

## Develop / publish

```powershell
cd sat-nav
bun install
bun run typecheck
bun x @mentra/cli@dev pack
```

Published from the `Char1ie72/Mentra-miniapps` repo: source lives in
`sat-nav/` there (icon as `icon.png.b64`, decoded in CI), the GitHub
Actions workflow packs every app and deploys GitHub Pages. Package name
`io.github.char1ie72.sat_nav` matches the `char1ie72.github.io`
domain, as Mentra requires.
