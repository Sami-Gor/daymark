# Changelog

## 2.5.0 — planned next Android release

**Release target: Daymark 2.5.0.** This is the next planned Android release after
shipped v2.1.0. It is not yet published or uploaded to Google Play. The current
source configuration carries provisional versionCode `4` and versionName
`2.5.0`; confirm the next unused versionCode in Play Console before producing
the release AAB. Do not treat this changelog entry as evidence of publication.

The native Android home-screen weather widget is an explicit part of the v2.5.0
scope. Widget implementation, per-widget statistic selection, saved-forecast
display and freshness/staleness presentation are covered by
[android-widget.md](android-widget.md). Physical-device acceptance and all
remaining release gates must pass before publication.

### What's planned since 2.1.0

- **Native Android home-screen weather widget (v2.5.0 release feature).** It shows the forecast already loaded in the app, and each widget can show the statistics you choose. It does not request location or fetch weather on its own. Widget freshness and stale-data messaging are part of this release scope. (#109)
- The °C / °F choice is remembered. (#111)
- A location result that arrives after you have moved on no longer replaces
  the forecast on screen. (#116)
- React 19.3.1 and lucide-react 1.73. (#110, #112)

Play listing text:

> Planned for Daymark 2.5.0: native Android home-screen weather widget, a
> remembered °C/°F choice, and location requests that ignore a result that
> arrived too late.
