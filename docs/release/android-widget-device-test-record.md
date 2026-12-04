# Daymark widget device test record

Unchecked record for the home-screen widget after the relative-age change.
Nothing in this file has been run. Every result is **Not run**. There is no
pass, and there is no failure from a device.

The behavior under test is described in
[`android-widget.md`](android-widget.md). The manifest minimum is 110dp by
110dp (`minWidth`, `minHeight`, `minResizeWidth`, `minResizeHeight`). On the
standard launcher cell size (70×n − 30), that minimum is a 2×2 cell. A shorter
2×1 is not offered while the minimum height stays 110dp. Some launchers use a
different grid; if they honor the minimum, they still cannot go below 110dp.

Build a debug APK from `artifacts/weather-app/android` with JDK 21
(`./gradlew :app:assembleDebug`) and install it. Open Daymark once so it loads
a forecast before adding the widget. Do not treat a JVM test as a substitute
for a row below.

## Space at the 110dp minimum

This is an estimate from the layout and the provider's padding, not a
measurement on a device.

When the widget is compact and the status is on its own line (stale or
missing, and narrower than 300dp), vertical padding is 4dp and horizontal
padding is 8dp. The inner height is 110 − 8 = 102dp. The inner width is
110 − 16 = 94dp.

Line boxes below assume about 1.3× the text size, which is a stand-in for
Roboto with font padding:

| Piece | Estimate |
| --- | --- |
| Place name, 15sp, one line | 20dp |
| Gap above the status | 2dp |
| Status, 9sp, two lines | 24dp |
| Gap above the temperature | 8dp |
| Temperature, 30sp | 39dp |
| Gap above the statistics | 6dp |
| Subtotal before the statistic row | 99dp |
| Room left in the 102dp inner height | about 3dp |
| One statistic row (8sp label and 12sp value) | about 27dp |

About 3dp remains for a row that needs about 27dp. The stale sentence and the
temperature sit above that row, so the age should stay visible and the
statistics are what run out of room. If the launcher's 2×2 cell is taller than
110dp, the row can fit. That has not been checked.

The long sentences do not fit on one 94dp line at 9sp (about 4.5dp a
character). English "May be out of date · 3h ago" is 28 characters, about
126dp. French "Peut être obsolète · il y a 3 h" and Spanish "Puede estar
desactualizado · hace 3 h" are longer. All three are expected to wrap to two
lines. The French narrow no-break space keeps `3` and `h` on the same line.

## Reaching two hours without changing the app

Neither method below has been used.

**Wait, with airplane mode.** Load a forecast while the network is available,
then turn airplane mode on and leave it on. The widget keeps the last snapshot
because it does not fetch. The age follows the real clock. The phrase changes
only when the widget redraws. The system redraw is not exactly every 30
minutes, so resize the widget when you want to read the age. Exactly two hours
after the load, that redraw should still be fresh. Any later redraw should be
stale, and the numbers should be unchanged. This is the method with the fewest
side effects. Hitting the exact two-hour instant means redrawing then, which
is easy to miss.

**Move the device clock.** This is the practical way to reach two hours and
three hours in one sitting.

1. Turn off automatic date and time.
2. Load a forecast on the network. If you redraw immediately, the widget
   should say it was updated just now. Note the clock time of that load.
3. Turn airplane mode on before another load can succeed.
4. Set the clock forward. `fetchedAt` is an absolute instant, so a later clock
   makes the saved forecast older.
5. Resize the widget so it redraws. Opening Daymark also redraws, but only
   while airplane mode stays on. A successful load would reset the age.
6. Clock equal to the load time plus 2:00:00: expect a fresh "Updated 2h ago"
   (or the French or Spanish equivalent).
7. Clock a second or a minute past that: expect stale, and still "2h ago",
   because hours are rounded down ("May be out of date · 2h ago").
8. Clock just past three hours: expect "May be out of date · 3h ago".
9. Turn automatic time back on and turn airplane mode off.

Caveats: one second past two hours is already stale, even though the words
still say two hours. The widget does not notice the new clock until it
redraws. Some launchers delay their own update, so resize after the clock
change. A successful network load resets `fetchedAt`. Changing the clock can
disturb other apps; restore it afterward. Do not treat a late system update as
a wrong age until a redraw has been forced.

## Record

| ID | Scenario | Steps | Expected | Result | Evidence |
| --- | --- | --- | --- | --- | --- |
| W1 | Smallest supported size | Add the widget and resize it to the smallest size the launcher allows. On a standard grid that size is 110×110dp. Set the device language to English. Load a forecast more than two hours old using the clock method, then resize once so the widget redraws. | The place, the temperature, and the full stale sentence are visible. The sentence is on its own line and shows the whole age, not a clipped clock time. See the space estimate: the statistic row may be clipped at exactly 110dp. The widget does not fetch. | Not run | — |
| W2 | Compact 2×2 where the launcher supports it | Place a 2×2 widget, or the launcher's two-by-two cell if that is larger than 110dp. Use a fresh forecast, then repeat with a stale one. | Fresh: place and temperature, no age line (narrow widgets hide a fresh status). Stale: the age is on its own line and the two statistics are readable if the cell is taller than the 110dp minimum. Saved statistics do not change. | Not run | — |
| W3 | Medium | Resize to a width of at least 300dp and a height around 280–320dp (about six statistics). Use a forecast about 25 minutes old, then a stale one. | Fresh status sits beside the place name ("Updated 25 min ago" or the localized phrase). Stale status also fits beside the place name. Six statistics, no chart. | Not run | — |
| W4 | Expanded | Resize taller than about 380dp and wider than 340dp, with hourly selected. Use a fresh forecast and a stale one. | Up to twelve statistics. Hourly appears when it is selected and the snapshot has hours. The age is visible and is not a clock time. Stale values stay on screen. | Not run | — |
| W5 | Long French stale message | Set the device language to French. Make the forecast older than two hours. View it at the 110dp minimum and at a medium width. | "Peut être obsolète · il y a …" with the narrow no-break space before `h` or `min`. At the minimum, the whole sentence is visible on its own line (two lines is expected). Accents and the apostrophe in a fresh "à l’instant" match the other French widget strings. Nothing is fetched. | Not run | — |
| W6 | Long Spanish stale message | Set the device language to Spanish. Make the forecast older than two hours. View it at the 110dp minimum and at a medium width. | "Puede estar desactualizado · hace …". At the minimum, the whole sentence is visible on its own line. The age is not clipped off the end. | Not run | — |
| W7 | Fresh forecast | Load a forecast and redraw within a minute. Leave it for about 25 minutes and redraw (resize). Leave it for about one hour and redraw. | In order: "Updated just now", "Updated 25 min ago", "Updated 1h ago", or the French or Spanish equivalents. Values match the app. | Not run | — |
| W8 | Forecast exactly two hours old | Use the clock method and set the clock to the load time plus exactly two hours. Resize to redraw. Keep airplane mode on. | Still fresh: "Updated 2h ago" (or the localized equivalent). The previous temperature and place are still shown. | Not run | — |
| W9 | Just over two hours | From W8, move the clock one minute further and resize. | Stale, and the hour is still rounded down: "May be out of date · 2h ago" (or the localized equivalent). Values unchanged. | Not run | — |
| W10 | Older than three hours | Move the clock to just past three hours after the load and resize. | "May be out of date · 3h ago" (or the localized equivalent). Values still the last successful load. | Not run | — |
| W11 | Resize without resetting the age | Note the age phrase. Resize through compact, medium, and expanded, then back. Do not open a network load. | The phrase is recalculated from the same `fetchedAt`. It does not jump back to "just now" because of the resize. Which statistics are visible may change; which ones are saved does not. | Not run | — |
| W12 | Temperature units without resetting the age | Note the age. In Daymark, switch Celsius and Fahrenheit. Leave airplane mode on if the forecast should not reload. | Temperatures convert. `fetchedAt` does not change, so the age does not reset. A successful reload would reset it; that is a new load, not a unit change. | Not run | — |
| W13 | Statistic selection without resetting the age | Note the age. Edit this widget's statistics and save. | The new statistics appear in the saved order. The age is unchanged. Another widget's selection is unchanged. | Not run | — |
| W14 | Airplane mode with a saved forecast | Load a forecast. Turn airplane mode on. Resize, wait, and move the clock past two hours if you also want the stale phrase. Open Daymark and let the refresh fail. | The last place, temperature, and other values stay. The age advances only with the clock and a redraw. No new forecast appears, and there is no offline badge. | Not run | — |
| W15 | Tap to open Daymark | Tap the place, the temperature, a statistic, the age line, and empty padding, on a small widget and a large one. | Each tap opens Daymark (`MainActivity`) and no other screen. There is no refresh control and no second target. | Not run | — |
| W16 | Two instances, independent statistics | Add two widgets. On the first, keep the defaults. On the second, select only Temperature. Resize both. Change units once. | The first still shows its own statistics. The second shows temperature only. Both show the same forecast and the same age, because they share one snapshot and do not each store a load time. | Not run | — |

Glance work raises the minimum height to 140dp. W1–W16 stay **Not run**.

| ID | Check | Expected | Result |
| --- | --- | --- | --- |
| G1 | Default glance card at about 250×300dp | Logo, age chip, five metrics, hourly, no condition sentence | Not run |
| G2 | 140dp height | No clipped metric row | Not run |
| G3 | Missing dew point | Em dash, row kept | Not run |
| G4 | Wind selected | Legacy grid kept | Not run |
| O1 | Intro before forecast | Not shown | Not run |
| O2 | Not now | Does not return | Not run |
| O3 | Pin rejected | Not claimed as added | Not run |
| O4 | Unsupported launcher | Manual instructions | Not run |
| O5 | Confirmed pin | Glance default, no configure screen | Not run |
| O6 | No new permission and no background fetch | Unchanged manifest, last forecast kept | Not run |
