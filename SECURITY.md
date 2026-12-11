# Security Policy

## Reporting a vulnerability

Please do **not** open a public GitHub issue for security problems.

Use [GitHub's private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-reviewing/privately-reporting-a-security-vulnerability) on this repository (Security → Report a vulnerability) if enabled. Otherwise, open a security advisory draft or contact the repository owner through their GitHub profile.

Please include a description, reproduction steps, and affected file paths where possible. Reports are handled in good faith; coordinated disclosure is appreciated.

## Scope

In scope: this repository's code and shipped artifacts — the React/Vite web app and PWA (`artifacts/weather-app`, deployed from `dist/public`), and the Android app built from `artifacts/weather-app/android` (Capacitor shell with the native `DaymarkVoice` plugin and bundled Kokoro model).

Out of scope: third-party services themselves (Open-Meteo, Google Play, device speech/TTS engines) and hosting-platform configuration outside this repository — though misconfigurations shipped *in* this repository (e.g. `public/_headers`) are in scope.

## Security posture

The posture below describes the current tree, prepared as Daymark 2.5.0
(versionCode 5 / versionName 2.5.0): shipped 2.1.0 together with the
temperature-unit preference and the Android home-screen widget. V1
(versionCode 1) remains a separate installed build with the older location and
speech path, pending retirement (see
[docs/release/play-console-checklist.md](docs/release/play-console-checklist.md)). See
[docs/release/version-2-privacy-hardening.md](docs/release/version-2-privacy-hardening.md).

### Web app / PWA

- **Client-only** — no backend, database, accounts, sessions, ads, analytics or telemetry
- **Minimal supply chain** — 12 runtime dependencies, lockfile-pinned, with a minimum-release-age install policy
- **Runtime validation** — every Open-Meteo response is parsed through Zod schemas at a single network boundary; malformed data degrades gracefully; all external fetches carry a 10-second timeout
- **Privacy by default** — geolocation only on explicit user action; coordinates rounded on-device using a latitude-aware grid with a 0.025° minimum step; longitude widens only where needed to keep a cell at least 3 km². Released v1.0.0 used two-decimal rounding and declared `ACCESS_FINE_LOCATION`. Current Android declares `ACCESS_COARSE_LOCATION` only, and both Android and the web/PWA use the same latitude-aware policy. Web storage keeps `daymark.locale` (language) and `daymark.unit` (temperature unit, `C` or `F`). The Android voice module also keeps a private `microphone-requested` flag in SharedPreferences named `daymark.permissions` only to avoid repeatedly prompting for permission after it has already been requested or denied. The web/PWA service worker caches the app shell; app code separately caches the locality dataset in Cache Storage. The Android app uses the dataset bundled with its assets. Location history, search history, transcripts, and web/PWA weather responses are not persisted. On Android, while a home-screen widget is placed, Daymark keeps one on-device copy of the latest forecast the app has already loaded (place name, unit, and the values drawn on the widget — not coordinates). The widget does not request location and does not make its own weather request.
- **Strict CSP** — production header set in `artifacts/weather-app/public/_headers` (`default-src 'none'`, `script-src 'self'`, `connect-src` limited to this origin and the Open-Meteo hosts; no `unsafe-eval`)
- **Service worker** — caches the same-origin app shell only; Open-Meteo traffic is never intercepted or cached
- **Speech** — *released v1.0.0:* recognition is delegated to the browser/platform speech service and may be processed remotely; Daymark stores no transcripts. *Current V2:* the web/PWA demo has no voice controls and does not invoke browser speech APIs. On Android, recognition runs on the device using the bundled **Parakeet TDT 0.6B v3 int8** model through the **sherpa-onnx** offline transducer. `android.speech.SpeechRecognizer` is not used anywhere in the Android voice path, and there is no generic recogniser, remote retry or silent fallback: if the model is missing or fails, voice input reports an explicit error. Android English narration uses the bundled Kokoro model. French/Spanish narration is unavailable in V2 (planned for a future version); there is no Android system-TTS, network-voice, or browser fallback.

### Android app (Capacitor)

- **Capacitor WebView** — loads bundled local assets only; no remote `server.url`; no new web origins beyond the data hosts above
- **Native voice** — the `DaymarkVoice` plugin runs the Kokoro model through Rust/JNI in-process for Android English narration. French/Spanish narration is unavailable in V2 and does not fall back to a system or network voice. `SystemSpeechPlugin` remains in the tree as unused source; it is not registered in `MainActivity`. Recognition is the on-device Parakeet plugin.
- **Permissions** — `INTERNET`, `ACCESS_COARSE_LOCATION` (approximate location only; `ACCESS_FINE_LOCATION` is not declared), `RECORD_AUDIO` (a user-initiated on-device recognition session, kept in memory), `MODIFY_AUDIO_SETTINGS`; no background location, storage or notification permissions; the home-screen widget adds none of those; `android:allowBackup="false"`. Released v1.0.0 also declared `ACCESS_FINE_LOCATION`.
- **Lifecycle** — local Kokoro narration stops on pause/background and requests audio focus per utterance; recognition sessions are cancelled on backgrounding. No background weather job. The home-screen widget is an exported `AppWidgetProvider` plus its configuration activity. The system asks it to redraw; that redraw reads the saved forecast and does not contact a server. The `WidgetSync` bridge accepts a snapshot from the bundled app and writes it only while a widget is placed.
- **Deep links** — restricted to the production host (`daymark-weather.pages.dev`) via the manifest intent filter and the app's runtime allow-list
- **Release/signing boundary** — the upload keystore and `keystore.properties` are gitignored and never committed; AABs are uploaded to Google Play, which re-signs them with the Play app-signing key (held by Google). No secrets ship in the client or native artifacts

## Supported versions

The default branch (`main`) is supported. There are no tagged releases yet; fixes apply to the tip of `main`. For current Android release status, consult the maintained release checklist rather than this security policy.
