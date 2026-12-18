# Astro Assistant 2 (Mentra miniapp for Even Realities G1)

Tonight's astronomical darkness, Moon phase/altitude, an hourly
cloud-cover forecast with a clear-sky score and best clear window, and a
ranked list of DWARF 3 targets for tonight — on the G1 lens and in the
phone UI. Includes a target guide (live azimuth/altitude, transit,
DWARF 3 framing/filter/exposure starting points) and an experimental
phone-compass page.

No API keys anywhere. Weather comes from the keyless Open-Meteo API.
Location is your phone's GPS (or a manual lat/lon you set in Settings);
it is sent to Open-Meteo rounded to about 1 km, only to fetch the
forecast. Astronomy is computed on-device. No cards, history or
recents are saved (v1.1.2): tonight/targets are computed live, the
cached forecast auto-deletes after 10 minutes and is refetched fresh,
and only settings (manual location, auto-page) persist.

## Load it from scratch (Windows, relay route)

This is a brand-new miniapp ("Astro Assistant 2", v1.1.2) with every fix
built in — phone-UI scrolling, tap controls, auto-paging, and Galaxy
Watch bezel paging (v1.1.0) and watch-button control (v1.1.1). It installs
alongside the old Astro Assistant, so there's no extracting over old
folders. Once it's working you can remove the old Astro Assistant from
Mentra and delete its old folder on the PC.

First, stop the old relay: in its PowerShell window press **Ctrl+C**, so
only one relay runs at a time.

`bun run release` fails on Windows (Mentra's CLI needs a system `zip`
that Windows doesn't have), and the LAN QR route can be blocked by
firewall/antivirus. Use Mentra's relay instead:

1. Extract `astro-assistant-2-source.zip` anywhere on your PC (e.g.
   Downloads). It contains one tidy `astro-assistant-2` folder.
2. Open PowerShell in that `astro-assistant-2` folder — the one with
   `package.json` directly inside it — and run:

   ```powershell
   bun install
   bun x @mentra/cli@dev dev --env prod
   ```

   (Note `bun x` with a space, and the `@dev` tag — plain `@mentra/cli`
   is an older CLI without the `dev` command.)
3. Sign in to Mentra in the browser if asked (same account as the
   Mentra app on your phone). You're probably still signed in from
   Conversation Summary, so it may go straight through.
4. It prints a link starting `https://apps.mentraglass.com/open?url=…`.
   Open that link on your phone; the miniapp installs into Mentra.
   Allow the **location** permission — GPS and the phone compass need it —
   and the **notifications** permission, so Galaxy Watch bezel page-turn
   commands (silent G1_SCROLL_DOWN / G1_SCROLL_UP notifications from the
   G1 Bezel phone companion) can reach it. Only those command titles are
   acted on; other notifications are ignored and never stored or sent
   anywhere.
5. Keep the PowerShell window running while you test. To restart later,
   rerun the same `bun x …` command in the folder.

## Using it

Lens pages turn themselves every 8 seconds (auto-page, on by default;
pauses 30 seconds after you page manually), cycling through all pages.
Turning the Galaxy Watch bezel pages the lens too (auto-page pauses
30 seconds after a bezel turn); the phone UI shows the last watch command
received and whether notification access is granted. Watch button:
**tap** (`G1_TOGGLE`) = refresh tonight's data/forecast, **long press**
(`G1_AI`) = jump to the best target's guide card (again = next target,
cycling the top 5).
Temple touchpad: single tap = next page, long press = refresh, triple
tap = auto-page on/off. Double tap is Mentra's screen-off gesture on
the G1 and cannot be overridden, so it is intentionally unused. The phone UI shows the last glasses input received,
for diagnosing what Mentra delivers from the temples:

1. **Tonight** — darkness window, Moon, verdict.
2. **Cloud forecast** — cloud now, clearest window, score /10, dew risk.
3. **Top targets tonight** — top 5 with peak altitude and transit time.
4. **Target guide** — the target selected in the phone UI: live
   azimuth/compass point, altitude, transit countdown, good window,
   framing hint.
5. **Phone compass (experimental)** — phone heading and the nearest
   listed target in that direction. Phone-in-hand only: the G1 has no
   compass Mentra can read (head up/down only), so this is your phone's
   compass, not the glasses'.

Phone UI: full tonight summary, 12-hour cloud bars (total + low/mid/high,
temperature, dew point, wind), the full ranked target list (tap to
select for the lens guide), DWARF 3 hints, and Settings for manual
lat/lon if GPS is unavailable.

Targets are ranked for a south-facing garden: peak altitude, hours
above 25° in darkness, brightness, DWARF-friendly size, southern
transit favoured, bright-Moon proximity penalised. Moon and bright
planets (Venus, Mars, Jupiter, Saturn) are included when well placed.

## Data sources and limitations

- **Weather:** Open-Meteo hourly forecast (`cloud_cover`,
  low/mid/high cloud, temperature, dew point, humidity, wind).
  A forecast, not a guarantee — cloud timing can be out by hours.
- **Astronomy:** low-precision in-app maths (Meeus-style Sun/Moon,
  JPL approximate planet elements). Planning-grade: positions good to
  roughly a degree for Moon/planets, arcminutes for catalogue targets.
  Not for mount pointing — the DWARF 3 does its own plate-solving.
- **DWARF 3 hints** assume the telephoto camera (~150 mm, about
  2.9° × 1.6° field). Filter/exposure suggestions are starting points;
  adjust for your sky and first subs.
- **Compass page** is experimental and phone-dependent; phone compasses
  drift near metal and need the phone held pointing where you look.
- Package name `com.example.astro_assistant2` is a placeholder. Publishing
  at a public HTTPS URL would require renaming it to start with that
  domain reversed (e.g. `alice.github.io` → `io.github.alice.*`).
  The relay/dev install route is exempt from that rule.
