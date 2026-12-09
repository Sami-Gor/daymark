import { PrivacyPolicyLayout } from '@/pages/privacy-layout';

/*
 * English privacy policy for Daymark V1 (1.0.0, closed testing) and the
 * current V2 production app (2.5.0, and later production releases that keep
 * these practices).
 *
 * This page is the source for the web/PWA and Android policy. It deliberately
 * separates Daymark-controlled processing from direct Open-Meteo requests and
 * web-host request metadata, distinguishes the deployed V1 website demo from
 * the Android V2 on-device path, and does not present French or Spanish
 * narration as a current capability.
 *
 * V2.5.0 disclosure status (matches OD-3): narration is English-only. French
 * and Spanish narration is deferred to V2.5.1, so this page must keep saying
 * it is unavailable until that build ships — the build flag, not the policy,
 * changes first. Audio is processed on-device and is not transmitted; the only
 * speech-derived network egress is the place name in a spoken question, which
 * is sent as text to Open-Meteo geocoding.
 */

export default function Privacy() {
  return (
    <PrivacyPolicyLayout
      lang="en"
      documentTitle="Privacy Policy — Daymark"
      title="Privacy Policy"
      brandNote="Privacy Policy"
      backLabel="← Back to weather"
      switcherLabel="Policy language"
      effectiveText="Effective date: October 27, 2026 · Last updated: December 9, 2026"
      tagline="Daymark — weather, simply"
    >
      <p>
        Daymark is a weather app for a limited web/PWA demo and a fuller Android app. Most
        processing happens in your browser or installed app, but Daymark sends weather,
        air-quality, and place-search requests directly to Open-Meteo, and the website host
        processes ordinary request metadata. This policy explains those flows and the choices
        available to you.
      </p>

      <h2>Who operates Daymark</h2>
      <p>
        Daymark is operated by Sami. For questions about this policy or your information, contact
        <a href="mailto:skylinelabdev@gmail.com"> skylinelabdev@gmail.com</a>.
      </p>

      <h2>V2 and V1 transition</h2>
      <p>
        This policy covers the Daymark V2 production app (currently version 2.5.0, and later
        production releases that keep the practices described here) and Daymark V1 (version 1.0.0),
        which remains in closed testing and may also remain installed on a device. Both versions use
        the Daymark name and package, but they do not behave identically. Existing V1 installations
        will not be deliberately disabled.
      </p>
      <p>
        Daymark V1&rsquo;s Android build requested precise location as well as approximate location,
        used browser/WebView speech recognition for voice input, and could use the device&rsquo;s
        default Android text-to-speech voice for French and Spanish narration. Daymark V2&rsquo;s
        Android build requests approximate location only, performs voice recognition on the device
        with Parakeet, and provides English Kokoro narration; French and Spanish narration is not
        available in V2. These differences apply according to the version you use.
      </p>
      <p>
        The currently deployed website/PWA demo is the V1 web experience and exposes the
        &ldquo;Ask Daymark&rdquo; and &ldquo;Hear today&rdquo; demo controls. When used, those controls
        invoke browser or platform speech-recognition and speech-synthesis services; they are not the
        Android V2 on-device Parakeet/Kokoro path. The current Google Play Data safety declaration
        covers the distributed versions and lists approximate and precise location, in-app search
        history, and voice or sound recordings as collected and shared. Precise location and voice
        remain relevant while V1 is in closed testing.
      </p>

      <h2>Weather and place-search requests</h2>
      <p>
        When the app opens, Daymark loads a forecast for London, its default place. That request is
        sent directly from your browser or installed app to Open-Meteo and does not require location
        permission.
      </p>
      <p>
        Weather, air-quality, and place-search data come from
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>. Requests go
        directly to:
      </p>
      <ul>
        <li><code>api.open-meteo.com</code> — forecasts</li>
        <li><code>air-quality-api.open-meteo.com</code> — air quality</li>
        <li><code>geocoding-api.open-meteo.com</code> — place search</li>
      </ul>
      <p>
        When you type in the search box, the text you enter is sent to Open-Meteo&rsquo;s geocoding
        service to suggest matching places. Daymark does not save your searches. Daymark does not
        operate a backend or application server for accounts, weather history, searches, or voice data.
      </p>
      <p>
        Those three Open-Meteo hosts are the complete set of servers Daymark&rsquo;s own code contacts.
        There is no analytics endpoint, no crash-reporting endpoint, no update check, and no
        configuration download. The Android app does not download models, voices, or locality data at
        runtime: they are packaged with the app. The Parakeet speech model is large enough that Google
        Play delivers it as an install-time asset pack, so Play &mdash; not a Daymark server &mdash;
        performs that one download under
        <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google&rsquo;s privacy policy</a>.
        The web/PWA additionally loads its own page, script, style, font, and data files from
        Daymark&rsquo;s static host, which is the Cloudflare Pages entry under &ldquo;Third parties&rdquo;
        below.
      </p>

      <h2>Location data</h2>
      <p>
        Daymark does not request location on load. Your device location is used only when you press
        &ldquo;Use my location&rdquo; and grant permission. You can skip location entirely and use the
        default place or search for a place.
      </p>
      <p>
        Android V2 declares <code>ACCESS_COARSE_LOCATION</code> only and does not declare
        <code>ACCESS_FINE_LOCATION</code>. V2 snaps device-derived coordinates to a 0.025-degree grid
        with a 0.025-degree minimum step on the device before they are sent to Open-Meteo. At high
        latitudes, the longitude spacing widens just enough to keep the represented area at least
        3 km²; the latitude step never goes below 0.025°. Near London this is roughly 2.8 km
        north/south and 1.7 km east/west (about 4.8 km²); at high latitude the longitude spacing may
        be wider. The grid reduces precision but does not anonymise the request: the rounded
        coordinates still leave your device and are sent to Open-Meteo.
      </p>
      <p>
        Android V1 declares both <code>ACCESS_COARSE_LOCATION</code> and
        <code>ACCESS_FINE_LOCATION</code>. Its device-location path used two-decimal coordinates
        (about 1.1 km at the latitude step) and may send those coordinates to Open-Meteo when V1 is
        used. Existing V1 installations retain that behaviour; it is not the V2 location path. The
        currently deployed website/PWA demo uses browser geolocation and the deployed V1 web
        behaviour, so its precision can differ from Android V2. The current V2 web build applies the
        same 0.025-degree privacy grid as Android V2 when it is deployed.
      </p>
      <p>
        The app returns to its default London location when you reload or reopen it.
      </p>
      <p>
        For device location, Daymark also resolves a nearby locality name (for example, a town name)
        locally from a static GeoNames dataset. The web/PWA downloads the dataset from Daymark&rsquo;s
        site and caches it locally; the Android app includes it in bundled assets. No reverse-geocoding
        service, including GeoNames, receives your coordinates.
      </p>

      <h2>Web/PWA demo</h2>
      <p>
        The currently deployed website/PWA demo is a limited V1 weather demo and exposes the
        &ldquo;Ask Daymark&rdquo; microphone control and &ldquo;Hear today&rdquo; narration control.
        If you use those controls, the browser or platform speech-recognition and speech-synthesis
        services may process your audio or narration request under their own terms. These controls
        are website demo features, not the Android V2 Parakeet or Kokoro path, and the demo should not
        be assumed to behave like the installed V2 Android app. The browser demo does not use the
        Android Parakeet or Kokoro models.
      </p>

      <h2>Android voice input (Ask Daymark)</h2>
      <p>
        Ask Daymark is optional on Android. It starts only when you press the microphone button and
        grant microphone permission. Your speech is processed on the device: recognition uses the
        bundled Parakeet TDT 0.6B v3 int8 model through the sherpa-onnx runtime, and no audio is
        uploaded for recognition. Audio is captured temporarily during that user-initiated session and
        held in memory for recognition; Daymark does not intentionally record or persist the audio or
        the resulting transcript, and does not send either to a Daymark server. The Android voice path
        has no Android SpeechRecognizer, browser-speech, or online-recogniser fallback in the code.
      </p>
      <p>
        Raw audio is not transmitted off the device by Daymark. What can leave the device is text you
        asked about: if you name a place in a question (&ldquo;what is the weather in Porto?&rdquo;),
        the recognised place name is sent as text to Open-Meteo&rsquo;s geocoding service to look up
        the location, exactly as if you had typed it in the search box, and the forecast for that
        place is then requested from Open-Meteo. If the place cannot be found or the request fails,
        Daymark says so rather than substituting another place. This audio and text behaviour is
        established from source review and automated tests, not from an independent packet-level
        capture of the shipped build, so it is not presented as a proof of zero egress for every
        device configuration.
      </p>

      <h2>Android narration</h2>
      <p>
        English narration is generated on your device by the bundled Kokoro model, and the audio is
        played locally; the narration text you hear and the audio produced from it stay on the device.
        Daymark does not store narration text.
      </p>
      <p>
        In version 2.5.0, narration is English only. French and Spanish narration is not offered in
        this release and is deferred to a later version (2.5.1); Daymark shows an unavailable message
        and does not fall back to Android system TTS, a network voice, or browser speech synthesis.
        Your choice of interface language does not change that: a French or Spanish interface is
        fully supported for text, but pressing the narration control does not speak the briefing in
        those languages yet.
      </p>

      <h2>Information stored on your device</h2>
      <p>
        Daymark stores the language code in local storage under <code>daymark.locale</code>. It also
        remembers your temperature-unit choice (<code>C</code> or <code>F</code>) under
        <code>daymark.unit</code>. When you choose a city yourself — by picking a search result or by
        naming it in a spoken question — it keeps that city under <code>daymark.place</code> so the
        next launch opens on it instead of the default city: the city name plus coordinates rounded to
        three decimal places (about 110 m). That record is written only for a city you chose, never
        for the default city and never from a device location fix, and it is not sent anywhere. On Android it also remembers whether the home-screen widget
        introduction was dismissed or completed, under <code>daymark.widgetIntro</code>
        (<code>dismissed</code> or <code>added</code>). That flag stays on the device and is not sent
        anywhere. The Android app also stores one private app-state value in
        SharedPreferences named <code>daymark.permissions</code>: the boolean
        <code>microphone-requested</code>, used only to avoid repeatedly prompting for microphone
        permission after it has already been requested or denied. These are display and app-state
        preferences, not a location, search, transcript, or weather history. The web/PWA does not
        store those histories. The web/PWA service worker caches app-shell resources, and the
        locality lookup uses Cache Storage for the static dataset; those are application resources, not
        user history. The Android app loads the locality dataset from bundled assets.
      </p>
      <p>
        The Android narration engine also copies the bundled Kokoro model and voice files (roughly
        93&nbsp;MB) from the app package into its own private app storage the first time narration
        runs, because the engine loads them from a file path. Those are copies of the app&rsquo;s own
        shipped resources, not your data. The app declares that its data is excluded from Android
        backup and device-to-device transfer, so they are not uploaded or copied to another device.
      </p>
      <p>
        On Android, you can add a home-screen weather widget, resize it, and choose the statistics and
        their order for each widget. While at least one widget is on the home screen, Daymark keeps one
        copy on the device of the latest forecast the app has already loaded: the place name shown in
        the app, the temperature unit, the time that forecast was saved, and the weather values needed
        to draw the widget. That copy is replaced the next time the app loads a forecast. It is not a
        history of earlier forecasts, and it does not include coordinates. The widget reads that saved
        copy. It does not request your location, it does not refresh weather in the background, and it
        does not contact Open-Meteo or any other server on its own. If the saved forecast is old, the
        widget keeps showing it and marks it as possibly out of date. Removing every widget deletes
        that saved forecast. Clearing the app&rsquo;s storage deletes it as well.
      </p>
      <p>
        Daymark&rsquo;s app code does not use cookies, browser session storage, or IndexedDB for user state. You can
        clear the language and temperature-unit preferences and application caches by clearing this site&rsquo;s or app&rsquo;s
        storage in your browser or device settings. Clearing local storage does not automatically
        delete data already retained by third-party providers such as Open-Meteo.
      </p>

      <h2>Third parties and retention</h2>
      <ul>
        <li>
          Open-Meteo — weather, air quality, and place search. Its current published privacy notice says
          it acts as an independent data controller, may keep troubleshooting webserver logs containing
          sensitive information such as geographical coordinates, and deletes those log files after 90
          days. Open-Meteo also receives ordinary network request metadata, including the source IP
          address and requested URL, to serve the request. Daymark does not use the IP address to
          identify you or to determine your location; Open-Meteo&rsquo;s notice says it may process IP
          addresses for technical reasons. Daymark does not control that retention. Please check
          Open-Meteo&rsquo;s current
          <a href="https://open-meteo.com/en/terms" target="_blank" rel="noreferrer">Terms &amp; Privacy</a>.
        </li>
        <li>
          Cloudflare Pages — static hosting for the web/PWA. Cloudflare processes standard website
          request metadata such as IP address, requested URL, and user agent for delivery, security,
          and abuse prevention under its own
          <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noreferrer">privacy policy</a>.
          Daymark does not claim a fixed Cloudflare retention period.
        </li>
        <li>
          GeoNames — the static locality dataset and local nearest-locality lookup. No coordinates are
          sent to GeoNames.
        </li>
        <li>
          The Parakeet speech model, Kokoro narration model, and sherpa-onnx runtime are bundled with the
          Android app or delivered as app assets. They run on the device for the features described
          above and are not contacted as services.
        </li>
        <li>
          Google Play &mdash; delivery of the app and of the large Parakeet speech-model asset pack. Play
          is part of the Android platform&rsquo;s own distribution and handles that download under
          Google&rsquo;s privacy policy. Daymark does not operate a server for it and receives no
          audio, transcript, or forecast data through it.
        </li>
      </ul>
      <p>
        Daymark does not include analytics, advertising, tracking pixels, or tracking SDKs. Daymark does
        not claim that every third-party service is independently secure or that all external processing
        is retained for zero days.
      </p>

      <h2>Security</h2>
      <p>
        The hosted web/PWA is served over HTTPS and uses the site&rsquo;s configured Content Security
        Policy. The installed Android app loads bundled local assets; the hosted site&rsquo;s HTTP
        security headers do not apply inside its WebView. Daymark is a static bundle with no secrets and
        no Daymark-operated backend. V2 weather, air-quality and place-search requests use HTTPS. We do
        not make a blanket encryption claim for V1 browser/WebView speech or system-TTS provider
        transport; those services are outside Daymark&rsquo;s control and should be assessed under
        their own terms. These are limited, verifiable properties; they are not a guarantee about
        third-party services or the entire device.
      </p>

      <h2>Age suitability</h2>
      <p>
        Daymark V1 and V2 are intended for adults aged 18 and over and are not directed to children.
        This is a Google Play target-audience declaration, not a technical access restriction or an
        age gate; Daymark does not claim that no minor can access the app. It has no user accounts and
        Daymark does not maintain profiles, location histories, search histories, or voice-transcript
        histories. Daymark does not use advertising or tracking IDs. The app does not ask for a date
        of birth. Selecting an adult audience does not by itself resolve any separate legal or
        regulatory assessment, including the UK Children’s Code where applicable.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>Use the default London forecast or place search without granting device location.</li>
        <li>Deny or revoke location permission in your browser or device settings.</li>
        <li>On Android, avoid Ask Daymark and use the weather features without microphone access.</li>
        <li>Deny or revoke microphone permission at any time.</li>
        <li>
          Keep spoken questions about the place already shown if you would rather not have a place
          name sent to Open-Meteo geocoding; naming a different place in a spoken question is what
          triggers that lookup.
        </li>
        <li>Choose Celsius or Fahrenheit for temperature display. Your choice is stored only in this browser or app&rsquo;s local storage under <code>daymark.unit</code>; valid values are <code>C</code> and <code>F</code>, and Celsius is used when no valid value is stored. It is not sent to any server, not synced to an account, and not used for telemetry.</li>
        <li>Clear the saved city, the language and temperature-unit preferences and application caches in your browser or device settings.</li>
      </ul>

      <h2>Changes and contact</h2>
      <p>
        If Daymark&rsquo;s practices change, this page will be updated and the effective date revised.
        Questions or concerns: <a href="mailto:skylinelabdev@gmail.com">skylinelabdev@gmail.com</a>.
        Daymark is operated by Sami.
      </p>
    </PrivacyPolicyLayout>
  );
}
