# Changelog

## 2.2.0

Prepared Play release: versionCode `4`, versionName `2.2.0`. This entry records
source metadata only. The uploaded Play artifact stays 2.1.0 (versionCode 3)
until a signed bundle is built and submitted. Play Data safety answers are
unchanged from 2.1.0.

### What's new since 2.1.0

- Home-screen weather widget. It shows the forecast already loaded in the app,
  and each widget can show the statistics you choose. It does not request
  location or fetch weather on its own. (#109)
- The °C / °F choice is remembered. (#111)
- A location result that arrives after you have moved on no longer replaces
  the forecast on screen. (#116)
- React 19.3.1 and lucide-react 1.73. (#110, #112)

Play listing text:

> Home-screen weather widget, a remembered °C/°F choice, and location requests
> that ignore a result that arrived too late.
