import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { useNativeNavigation } from '@/hooks/use-native-navigation';
import NotFound from '@/pages/not-found';
import Privacy from '@/pages/privacy';
import PrivacyFr from '@/pages/privacy-fr';
import PrivacyEs from '@/pages/privacy-es';
import StorePreview from '@/pages/store-preview';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import {
  fetchWeather,
  WeatherFetchError,
  timeLabel,
  type Place,
  type WeatherPayload,
} from '@/lib/weather';
import { LoadingState } from '@/components/weather/LoadingState';
import { WEATHER_ERROR_KEYS, WeatherError, type WeatherErrorCode } from '@/components/weather/WeatherError';
import { TopBar } from '@/components/weather/TopBar';
import { CurrentWeather } from '@/components/weather/CurrentWeather';
import { TemperatureSection } from '@/components/weather/TemperatureSection';
import { RainSection } from '@/components/weather/RainSection';
import { SunDaylightSection } from '@/components/weather/SunDaylightSection';
import { DailyForecast } from '@/components/weather/DailyForecast';
import { WeatherDetails } from '@/components/weather/WeatherDetails';
import { MicroClimateForecast } from '@/components/weather/MicroClimate';
import { UVForecast } from '@/components/weather/UVForecast';
import { AirQualityForecast } from '@/components/weather/AirQualityForecast';
import { WeatherAlerts } from '@/components/weather/WeatherAlerts';
import { deriveDayCue } from '@/lib/day-cue';
import { resolveDeviceLocation } from '@/lib/location-privacy';
import {
  LOCATION_RETRY_KEY,
  locationFailureFromCode,
  locationFailureKey,
  type LocationFailure,
} from '@/lib/location-feedback';
import { ensureLocalityIndex, lookupLocality } from '@/lib/locality';
import { createWeatherRequestGate } from '@/lib/weather-requests';
import { createPlaceSelectionController } from '@/lib/place-selection';
import { readStoredPlace, storePlace } from '@/lib/place-preference';
import { useLocale } from '@/hooks/use-locale';
import { useUnit } from '@/hooks/use-unit';
import { useWidgetForecastSync } from '@/hooks/use-widget-forecast-sync';
import { WidgetIntro } from '@/components/weather/WidgetIntro';
import { introDecision, readWidgetIntroFlag, writeWidgetIntroFlag } from '@/lib/widget-intro';
import { widgetHasPlaced } from '@/lib/widget-sync';

const LONDON = { name: 'London', admin1: 'England', country: 'United Kingdom', latitude: 51.5074, longitude: -0.1278 };

function Home() {
  const { t, locale } = useLocale();
  const { unit, setUnit } = useUnit();
  // A city the user picked on purpose survives a cold start, including the one
  // a tap on the home-screen widget causes; otherwise the app opens on London.
  const [place, setPlace] = useState<Place>(() => readStoredPlace() ?? LONDON);
  const initialPlace = useRef(place).current;
  const [weather, setWeather] = useState<WeatherPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<WeatherErrorCode | ''>('');
  const [isLocating, setIsLocating] = useState(false);
  const [locationFailure, setLocationFailure] = useState<LocationFailure | null>(null);
  const requestGate = useRef(createWeatherRequestGate()).current;
  const selection = useRef(createPlaceSelectionController()).current;
  const isAndroidNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const [widgetIntroOpen, setWidgetIntroOpen] = useState(false);
  const widgetIntroDecided = useRef(false);

  const loadWeather = useCallback(async (
    nextPlace: Place,
    isCurrent: () => boolean = () => true,
  ): Promise<boolean> => {
    const request = requestGate.begin(isCurrent);
    setIsLoading(true);
    setError('');
    try {
      const result = await fetchWeather(nextPlace);
      // The newest request wins; a location request also requires its
      // selection to still be current, so a hidden or superseded location
      // attempt cannot replace the displayed place.
      if (!requestGate.isCurrent(request)) return false;
      // Atomic swap: the new place and its payload land together, and the
      // previous render stays mounted until they do.
      setPlace(nextPlace);
      setWeather(result);
      return true;
    } catch (err) {
      if (requestGate.isCurrent(request)) {
        setError(err instanceof WeatherFetchError ? err.code : 'unknown');
      }
      return false;
    } finally {
      // Only the newest request owns the shared loading state. An invalidated
      // location request still clears it when no newer request exists (for
      // example after backgrounding), so the indicator never sticks.
      if (requestGate.ownsLoading(request)) setIsLoading(false);
    }
  }, [requestGate]);

  const selectPlace = useCallback((nextPlace: Place) => {
    // A newer selection supersedes any in-flight "Use my location" request
    // (DAYMARK-LOC-001).
    selection.invalidate();
    storePlace(nextPlace);
    setIsLocating(false);
    void loadWeather(nextPlace);
  }, [loadWeather]);

  /*
   * A place the user named by voice comes with its forecast already fetched, so
   * it is applied straight to the visible pair instead of being refetched. It
   * takes over the same bookkeeping as a typed selection: any in-flight
   * geolocation fix or weather request is invalidated, so a slow "Use my
   * location" answer can never replace the city the user just spoke.
   */
  const applySpokenPlace = useCallback((spokenPlace: Place, payload: WeatherPayload) => {
    selection.invalidate();
    storePlace(spokenPlace);
    setIsLocating(false);
    setLocationFailure(null);
    requestGate.begin(() => true); // supersede any in-flight forecast request
    setPlace(spokenPlace);
    setWeather(payload);
    setError('');
  }, [requestGate, selection]);

  const findMe = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationFailure('unsupported');
      return;
    }
    // A new attempt replaces any stale location notice, including a denial.
    setLocationFailure(null);
    const id = selection.nextId();
    setIsLocating(true);
    setError('');
    // WebView geolocation can remain pending when the permission is revoked or
    // the platform never invokes either callback. Keep an independent UI
    // deadline so the user always gets the localized retry/fallback notice.
    let locationDeadline: ReturnType<typeof setTimeout> | undefined;
    const clearLocationDeadline = () => {
      if (locationDeadline !== undefined) {
        clearTimeout(locationDeadline);
        locationDeadline = undefined;
      }
    };
    locationDeadline = setTimeout(() => {
      if (id !== selection.currentId()) return;
      selection.invalidate(); // late native callbacks must not replace the fallback
      setIsLocating(false);
      setLocationFailure('timeout');
    }, 12500);
    // The locality dataset loads in parallel with the GPS fix; it only ever
    // improves the place label and never delays weather (see below).
    void ensureLocalityIndex().catch(() => undefined);
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      clearLocationDeadline();
      // Both Android and web/PWA apply the same latitude-aware on-device grid
      // (0.025° latitude minimum; longitude widens where needed to preserve
      // 3 km²). Android additionally requests only ACCESS_COARSE_LOCATION, so
      // no unrounded fix is used for a weather request.
      let fix: { latitude: number; longitude: number };
      try {
        fix = resolveDeviceLocation(coords.latitude, coords.longitude);
      } catch {
        // A malformed or non-finite fix must not leave the button stuck in
        // "Finding you…" or reach Open-Meteo.
        if (id === selection.currentId()) {
          setIsLocating(false);
          setLocationFailure('invalid');
        }
        return;
      }
      const { latitude, longitude } = fix;
      try {
        // A newer search or location interaction wins over this older one.
        if (id !== selection.currentId()) return;
        const fallbackName = t('current.yourLocation');
        // Weather starts immediately from the privacy-filtered coordinates; naming is
        // enhancement-only and is resolved locally while weather loads.
        const loaded = await loadWeather(
          { name: fallbackName, latitude, longitude },
          () => id === selection.currentId(),
        );
        if (!loaded || id !== selection.currentId()) return;
        // A successful fix clears any earlier denial/timeout notice.
        setLocationFailure(null);
        let match: Awaited<ReturnType<typeof lookupLocality>> = null;
        try {
          match = await lookupLocality(latitude, longitude);
        } catch {
          // Naming is enhancement-only. A failed locality or place-name lookup
          // must not clear the forecast that just loaded.
          return;
        }
        if (!match || match.confidence === 'low' || id !== selection.currentId()) return;
        // Update only the label, only for the current intent, and only while
        // the GPS fallback is still displayed. Weather is never refetched.
        setPlace((current) => (
          id === selection.currentId() && current.name === fallbackName
            ? { ...current, name: match.name }
            : current
        ));
      } finally {
        if (id === selection.currentId()) setIsLocating(false);
      }
    }, (geoError) => {
      clearLocationDeadline();
      if (id !== selection.currentId()) return;
      setIsLocating(false);
      setLocationFailure(locationFailureFromCode(geoError?.code));
    }, {
      // A cold mobile GPS fix routinely takes longer than 5 s, so give the
      // browser room to deliver a first fix before it reports a timeout.
      // Cached recent fixes are still returned immediately (maximumAge).
      enableHighAccuracy: false,
      maximumAge: 300000,
      timeout: 12000,
    });
  }, [loadWeather, t]);

  // No location permission is requested on load (DAYMARK-SEC-002): the app
  // opens on the default location and only asks when the user presses the
  // location button.
  useEffect(() => { void loadWeather(initialPlace); }, [loadWeather, initialPlace]);

  // A fix that arrives after the app was backgrounded is stale. Invalidate the
  // pending location intent so it cannot replace a later user action or update
  // the UI while the app is no longer in front. No permission is requested here.
  useEffect(() => {
    const cancelLocationOnHide = () => {
      if (document.visibilityState !== 'hidden') return;
      selection.invalidate();
      setIsLocating(false);
    };
    document.addEventListener('visibilitychange', cancelLocationOnHide);
    return () => document.removeEventListener('visibilitychange', cancelLocationOnHide);
  }, []);

  const showInitialLoading = isLoading && !weather;
  const isRefreshing = isLoading && Boolean(weather);

  const weatherState = weather?.current ?? {};
  const updatedLabel = useMemo(() => {
    if (!weatherState.time) return t('current.forecastReady');
    return t('current.updated', { time: timeLabel(weatherState.time, locale) });
  }, [weatherState.time, t, locale]);
  const dayCue = useMemo(() => (weather ? deriveDayCue(weather) : null), [weather]);
  const privacyHref = locale === 'fr' ? '/fr/privacy' : locale === 'es' ? '/es/privacy' : '/privacy';
  useWidgetForecastSync(weather, place, unit, locale);

  useEffect(() => {
    if (!weather || !isAndroidNative || widgetIntroDecided.current) return undefined;
    let cancel = false;
    void (async () => {
      const placed = await widgetHasPlaced();
      if (cancel) return;
      const decision = introDecision({
        isAndroid: true,
        weatherReady: true,
        flag: readWidgetIntroFlag(),
        widgetsPlaced: placed,
      });
      if (decision === 'record-added') writeWidgetIntroFlag('added');
      if (decision === 'show') setWidgetIntroOpen(true);
      widgetIntroDecided.current = true;
    })();
    return () => { cancel = true; };
  }, [weather, isAndroidNative]);

  return (
    <div className="weather-app">
      <div className="app-shell">
        <TopBar unit={unit} onUnitChange={setUnit} onFindMe={() => findMe()} isLocating={isLocating} isRefreshing={isRefreshing} onAddWidget={isAndroidNative ? () => setWidgetIntroOpen(true) : undefined} />

        {locationFailure && (
          <div className="refresh-error" role="alert" data-testid="location-notice">
            <span>{t(locationFailureKey(locationFailure, isAndroidNative), { place: place.name })}</span>
            <button
              type="button"
              className="refresh-retry"
              onClick={() => findMe()}
              data-testid="button-location-retry"
            >
              {t(LOCATION_RETRY_KEY)}
            </button>
          </div>
        )}

        {showInitialLoading && <LoadingState />}
        {!showInitialLoading && !weather && error && <WeatherError code={error} onRetry={() => void loadWeather(place)} />}
        {weather && (
          <>
            {error && (
              <div className="refresh-error" role="alert" data-testid="refresh-error">
                <span>{t(WEATHER_ERROR_KEYS[error])}</span>
                <button type="button" className="refresh-retry" onClick={() => void loadWeather(place)} data-testid="button-refresh-retry">{t('error.retry')}</button>
              </div>
            )}
            <main aria-busy={isRefreshing}>
              <CurrentWeather
                place={place}
                weather={weather}
                unit={unit}
                dayCue={dayCue ?? deriveDayCue(weather)}
                updatedLabel={updatedLabel}
                isLocating={isLocating}
                onFindMe={() => findMe()}
                onSelectPlace={selectPlace}
                onSpokenPlace={applySpokenPlace}
              />
              <WeatherAlerts weather={weather} unit={unit} />
              <div className="content-grid">
                <TemperatureSection weather={weather} unit={unit} />
                <RainSection weather={weather} />
                <WeatherDetails weather={weather} unit={unit} />
                <SunDaylightSection weather={weather} />
                <div className="pair-card section-wide" data-testid="forecast-pair">
                  <DailyForecast weather={weather} unit={unit} />
                  <MicroClimateForecast weather={weather} place={place} unit={unit} />
                </div>
                <UVForecast weather={weather} />
                <AirQualityForecast weather={weather} />
              </div>
            </main>
          </>
        )}
        {!isAndroidNative && (
          <p className="web-demo-note" data-testid="web-demo-note">
            {t('demo.webLimited')}
          </p>
        )}
        {isAndroidNative && (
          <WidgetIntro open={widgetIntroOpen} weather={weather} place={place} unit={unit} onClose={() => setWidgetIntroOpen(false)} />
        )}
        <footer className="footer-note"><span><CalendarDays size={11} style={{ verticalAlign: 'middle', marginRight: 5 }} /> {t('footer.by')}</span><span className="footer-links"><a href="https://open-meteo.com/" target="_blank" rel="noreferrer" data-testid="link-open-meteo">open-meteo.com</a><Link href={privacyHref} data-testid="link-privacy">{t('footer.privacy')}</Link></span></footer>
      </div>
    </div>
  );
}

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/privacy" component={Privacy} />
        <Route path="/fr/privacy" component={PrivacyFr} />
        <Route path="/es/privacy" component={PrivacyEs} />
        <Route path="/store-preview" component={StorePreview} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function NativeNavigation() {
  useNativeNavigation();
  return null;
}

function App() {
  return (
    <>
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <Router />
        <NativeNavigation />
      </WouterRouter>
      <Toaster />
    </>
  );
}

export default App;
