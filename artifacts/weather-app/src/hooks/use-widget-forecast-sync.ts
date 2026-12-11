import { useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import type { Locale } from '@/lib/i18n';
import { syncWidgetSnapshot } from '@/lib/widget-sync';
import { buildWidgetSnapshot } from '@/lib/widget-snapshot';
import type { Place, Unit, WeatherPayload } from '@/lib/weather';

/**
 * Keeps a placed widget aligned with the forecast already on screen.
 * A failed refresh does not replace the previous snapshot, because `weather`
 * only changes after a successful load. Returning to the app pushes the same
 * in-memory forecast again so a widget added while Daymark was open can draw
 * it without a new request.
 */
export function useWidgetForecastSync(
  weather: WeatherPayload | null,
  place: Place,
  unit: Unit,
  locale: Locale,
): void {
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Successful load time only. Locale, unit, and place-label changes reuse it.
  useEffect(() => {
    if (weather) setSavedAt(Date.now());
  }, [weather]);

  const snapshot = useMemo(() => {
    if (!weather || savedAt == null) return null;
    return buildWidgetSnapshot({
      weather,
      placeName: place.name,
      country: place.country,
      countryCode: place.countryCode,
      unit,
      locale,
      fetchedAt: savedAt,
    });
  }, [weather, place.name, place.country, place.countryCode, unit, locale, savedAt]);

  useEffect(() => {
    if (snapshot) syncWidgetSnapshot(snapshot);
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot) return;
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
    let remove = () => {};
    let active = true;
    void CapacitorApp.addListener('appStateChange', (state) => {
      if (state.isActive) syncWidgetSnapshot(snapshot);
    }).then((handle) => {
      if (active) remove = () => { void handle.remove(); };
      else void handle.remove();
    }).catch(() => undefined);
    return () => {
      active = false;
      remove();
    };
  }, [snapshot]);
}
