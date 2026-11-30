# Daymark Android weather widget — v2.5.0 release feature

**Release assignment: Daymark 2.5.0.** The native Android home-screen weather
widget is an explicit, named feature of the next planned Android release
(v2.5.0). It is not being deferred to a later version, and this document does
not claim that v2.5.0 has already shipped. Widget implementation and its
freshness/staleness behaviour must pass the documented physical-device checks
and the wider v2.5.0 release gates before publication.

The home-screen widget is a native `AppWidgetProvider` in the Capacitor app
(`artifacts/weather-app/android`). It is resizable and each placed widget keeps
its own statistic selection. It draws the forecast Daymark has already loaded.
It does not request location and it does not call Open-Meteo.

## v2.5.0 widget behaviour and scope

The v2.5.0 widget displays the latest forecast Daymark has already loaded and
saved on-device. It does not independently request location or make background
weather requests. The freshness refinement is part of the v2.5.0 acceptance
scope: show the age of the saved forecast in relative terms and clearly mark
stale information. The minimum-size layout and all supported launcher sizes
still require physical-device verification.

## Conflict with draft PR #48

[PR #48](https://github.com/Sami-Gor/daymark/pull/48) specified a native
Open-Meteo client and a network-constrained `JobScheduler` refresh every 30
minutes, plus stored coordinates so that job could run after the app closed.
The README's v2.5 promise is the opposite on that point: the widget refreshes
its display from forecast data Daymark has already saved, keeps the last
successful forecast with a staleness indicator, and does not independently
request location or make background weather requests.

This implementation follows the README. The layout, the twelve statistics, the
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

Twelve statistics, chosen and ordered per widget instance:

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

New widgets start with temperature, feels-like, humidity, wind, rain chance,
hourly, UV, and sunrise/sunset. The configuration screen is a checkbox list
with up/down priority. Resizing changes how many of the saved statistics fit.
It does not edit the saved selection. Removing a widget deletes its statistic
list. Removing the last widget deletes the saved forecast.

A 2×2 widget shows the current reading and two statistics. Taller and wider
sizes reveal more cells and, when hourly is selected and there is room, the
next four hours. Tapping the widget opens `MainActivity`.

Condition text and the air-quality category are the same strings the app
already shows, in the app language at the time the forecast was saved. Widget
chrome (statistic names, configuration screen, staleness) follows the device
language (English, French, Spanish).

## Data

`buildWidgetSnapshot` in `src/lib/widget-snapshot.ts` reads the forecast object
the app already holds. The Capacitor `WidgetSync` plugin receives that object.
The native side stores it in private SharedPreferences (`daymark_widget_data`)
only while at least one widget is placed, then asks the provider to redraw.
The snapshot has the place name, unit, save time, and display values. A
payload that contains latitude or longitude is rejected and not stored.

The system widget update period is 30 minutes. That call only rebinds the
saved snapshot and the staleness label. A snapshot older than two hours is
marked "May be out of date" and is still shown. Until the app has saved a
forecast, the widget says to open Daymark. There is no widget network client.

Pressure and visibility were not previously on the app's forecast request.
They are now fields on the same user-initiated `api.open-meteo.com` forecast
call (`pressure_msl` on `current`, `visibility` on `hourly`). No new host was
added. If Open-Meteo omits a value, the widget shows `—`.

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
5. Turn on airplane mode, wait until the saved forecast is more than two hours
   old (or move the device clock forward), and confirm the widget still shows
   the last values and a "may be out of date" label. It must not gain a new
   forecast until the app successfully loads one.
6. Remove every widget and confirm a later app launch does not need to keep
   the snapshot (the native store is cleared when the last widget is removed).

Launcher grids differ. Hourly detail needs a tall widget. These checks are not
covered by the JVM tests.

## Automated checks

JVM tests cover statistic order, formatting, staleness, snapshot JSON (including
rejection of coordinates), and size capacity. Vitest covers the snapshot built
from a forecast payload and scans the widget sources for a network client.
Browser tests cover the privacy-policy sentences.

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
- Physical-device pass for hourly detail, landscape, other launchers, and
  removal across a reboot. No instrumented launcher test is in CI.
