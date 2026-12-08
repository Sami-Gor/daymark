# Daymark Android weather widget

> **Baseline note (2026-11-30):** V2.5/V3.0 status is governed by the single authoritative record [`DAYMARK-V25-V30-AUTHORITATIVE-BASELINE.md`](../../DAYMARK-V25-V30-AUTHORITATIVE-BASELINE.md). This document describes the coordinate-free widget as the preferred direction, subject to V2.5 verification. It is not a V2.5 release record or a V3.0 implementation specification.

The home-screen widget is a native `AppWidgetProvider` in the Capacitor app
(`artifacts/weather-app/android`). It is resizable and each placed widget keeps
its own statistic selection. It draws the forecast Daymark has already loaded.
It does not request location and it does not call Open-Meteo.

## Conflict with draft PR #48

[PR #48](https://github.com/Sami-Gor/daymark/pull/48) specified a native
Open-Meteo client and a network-constrained `JobScheduler` refresh every 30
minutes, plus stored coordinates so that job could run after the app closed.
The historical README v2.5 release promise was the opposite on that point; the authoritative baseline supersedes that release framing while retaining the coordinate-free direction. The widget refreshes
its display from forecast data Daymark has already saved, keeps the last
successful forecast with a staleness indicator, and does not independently
request location or make background weather requests.

This implementation follows the coordinate-free direction described above. The layout, the twelve statistics, the
per-instance configuration activity, and the tap-to-open behaviour come from
that draft. The native HTTP client, the refresh job, `ACCESS_NETWORK_STATE`,
`RECEIVE_BOOT_COMPLETED`, and stored coordinates do not.

The draft also synced place and unit only after an explicit in-app action, so
opening the app on its default London forecast would not replace a widget the
user had pointed at another city. The app itself does not remember that city:
every launch loads London until the user searches or uses device location.
The widget now follows the forecast the app last loaded successfully, including
that launch forecast. A failed refresh leaves the previous snapshot in place.

## What the widget shows

Thirteen statistics, chosen and ordered per widget instance:

1. Temperature and conditions
2. Feels like
3. Humidity
4. Wind speed and direction
5. Rain probability
6. Hourly forecast
7. Rainfall amount
8. UV index
9. Air quality
10. Pressure
11. Visibility
12. Sunrise and sunset
13. Dew point, copied from the provider field only

New widgets start with temperature, air quality, UV, dew point, sunrise/sunset
and the hourly forecast on the glance card. A saved selection that includes any
other statistic keeps the earlier grid and is not rewritten. The configuration
screen is a checkbox list with up/down priority. Resizing changes how much of
the card fits. It does not edit the saved selection. Removing a widget deletes
its statistic list. Removing the last widget deletes the saved forecast.

A 2×2 widget shows the current reading and two statistics. Taller and wider
sizes reveal more cells and, when hourly is selected and there is room, the
next four hours. Tapping the widget opens `MainActivity`.

Condition text and the air-quality category are the same strings the app
already shows, in the app language at the time the forecast was saved. Widget
chrome (statistic names, configuration screen, and the forecast-age line)
follows the device language (English, French, Spanish).

## Data

`buildWidgetSnapshot` in `src/lib/widget-snapshot.ts` reads the forecast object
the app already holds. The Capacitor `WidgetSync` plugin receives that object.
The native side stores it in private SharedPreferences (`daymark_widget_data`)
only while at least one widget is placed, then asks the provider to redraw.
The snapshot has the place name, unit, save time, and display values. A
payload that contains latitude or longitude is rejected and not stored.

Pressure and visibility were not previously on the app's forecast request.
They are now fields on the same user-initiated `api.open-meteo.com` forecast
call (`pressure_msl` on `current`, `visibility` on `hourly`). No new host was
added. If Open-Meteo omits a value, the widget shows `—`.

## Forecast age

The status line is a relative age, not a clock time. It is computed from the
snapshot's `fetchedAt`, which is the time Daymark successfully loaded that
forecast. The phrase is calculated again whenever the widget redraws. Resizing
the widget, switching the device language, changing the temperature unit, or
editing the selected statistics does not change `fetchedAt`. A failed refresh
does not replace the snapshot, so it does not move the age either.

While the forecast is still fresh, English reads:

- "Updated just now" (under one minute)
- "Updated 25 min ago"
- "Updated 1h ago"

Minutes and hours are rounded down. A forecast saved 90 minutes ago reads
"Updated 1h ago", not "2h ago".

The forecast is stale only when it is older than two hours
(`now - fetchedAt > 2 hours`). A forecast that is exactly two hours old stays
fresh and reads "Updated 2h ago". One millisecond past two hours is stale, and
the values stay on screen. Because hours are rounded down, that first stale
redraw still says two hours: "May be out of date · 2h ago". At three hours it
says "May be out of date · 3h ago".

A missing or invalid timestamp (absent, not a number, zero, or negative) does
not invent an age. The status line says "Open Daymark to load weather". A
timestamp ahead of the redraw is not stale and is not shown as a negative age;
the fresh phrase is "Updated just now".

French and Spanish use the same rules. French places a narrow no-break space
before `min` and `h` (`Mis à jour il y a 25 min`, `Mis à jour il y a 1 h`,
`Peut être obsolète · il y a 3 h`) and the same apostrophe as the other French
widget strings (`Mis à jour à l’instant`). Spanish reads `Actualizado ahora
mismo`, `Actualizado hace 25 min`, `Actualizado hace 1 h`, and `Puede estar
desactualizado · hace 3 h`.

On a widget narrower than 300dp, a stale or missing status is drawn on its own
line under the place name, wrapping to at most two lines, so the age is not
cut off the end of the place row. A fresh status stays hidden on those narrow
sizes. Wider widgets keep the status beside the place name.

`android:updatePeriodMillis` is `1800000` (30 minutes). That value asks the
system to redraw the widget. It does not guarantee a redraw at exactly 30
minutes: Android's widget alarm is inexact and can be delayed. Whenever a
redraw does happen — that system hint, a resize, or Daymark handing over a
snapshot — it only rebinds the saved forecast and this age phrase. It does not
fetch weather, request location, or contact Open-Meteo. There is no widget
network client.

No physical-device pass of this age presentation has been completed. The
unchecked record is
[`android-widget-device-test-record.md`](android-widget-device-test-record.md).

## How to test on a device

1. Build with JDK 21 from `artifacts/weather-app/android`. `./gradlew assemble`
   builds debug and release. Without the gitignored upload keystore the release
   APK is unsigned; when `keystore.properties` is present the release build is
   signed as before. `./gradlew :app:assembleDebug` is enough to install a
   debug build on a device or emulator.
2. Open Daymark once so it loads a forecast. Add the "Daymark weather" widget
   from the launcher. The configuration screen should open.
3. Leave the default statistics, save, and confirm the widget shows the place
   name and temperature from the app. Resize it taller and confirm more
   statistics appear without changing the saved selection.
4. Add a second widget and select only Temperature. Confirm the first widget
   still shows its own statistics.
5. Turn on airplane mode and confirm the widget keeps the last values. A fresh
   forecast reads "Updated just now", "Updated 25 min ago", or "Updated 1h ago"
   (or the French or Spanish equivalent). Exactly two hours after the load it
   is still fresh. Older than two hours, it is still shown and the status
   becomes "May be out of date" with the rounded age. It must not gain a new
   forecast until the app successfully loads one. Practical ways to reach those
   ages, and the caveats, are in
   [`android-widget-device-test-record.md`](android-widget-device-test-record.md).
   That record has not been run.
6. Remove every widget and confirm a later app launch does not need to keep
   the snapshot (the native store is cleared when the last widget is removed).

Launcher grids differ. Hourly detail needs a tall widget. These checks are not
covered by the JVM tests.

## Automated checks

JVM tests cover statistic order, relative-age formatting, the two-hour
boundary (exactly two hours stays fresh), missing and future timestamps,
English, French, and Spanish phrase resources, snapshot JSON (including
rejection of coordinates), and size capacity. Vitest covers the snapshot built
from a forecast payload and scans the widget sources for a network client.
Browser tests cover the privacy-policy sentences. None of these are a
physical-device pass.

## Confirmed

- Google Play Console Data safety. The owner confirmed on 29 November 2026
  that the Data safety answers are unchanged. The widget does not transmit a
  new copy of location or weather; Play's "collected" means transmitted off
  the device, so this on-device snapshot is not a new collected type. No
  background-location or background-weather answer was added. See the widget
  row in `docs/release/play-console-checklist.md`.

## Still needs a person

- Publish the updated English, French, and Spanish privacy policy with the
  website deploy and the Android build that contains the widget. The policy
  source in this repo is not live until that happens.
- Physical-device pass for the forecast-age phrases, hourly detail, landscape,
  other launchers, and removal across a reboot. The unchecked steps are in
  [`android-widget-device-test-record.md`](android-widget-device-test-record.md).
  No instrumented launcher test is in CI, and this document does not record
  that pass as done.
