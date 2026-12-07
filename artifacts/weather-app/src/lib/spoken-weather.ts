import { resolveSpokenPlace } from './weather-intents';
import { fetchWeather, type WeatherPayload } from './weather';
import type { Locale } from './i18n';

export type SpokenWeatherResolution =
  | { kind: 'resolved'; weather: WeatherPayload; locationName: string }
  | { kind: 'not-found'; requestedName: string }
  | { kind: 'unavailable'; requestedName: string };

/**
 * Resolve a place named in a spoken question through the existing geocoding
 * service and fetch that place's forecast. Returning null means the question
 * did not name a different place, so the displayed forecast can be used.
 * Failures are explicit; the caller must not fall back to London.
 */
export async function resolveSpokenWeather(
  question: string,
  locale: Locale,
): Promise<SpokenWeatherResolution | null> {
  let resolution: Awaited<ReturnType<typeof resolveSpokenPlace>>;
  try {
    resolution = await resolveSpokenPlace(question, locale);
  } catch {
    return { kind: 'unavailable', requestedName: '' };
  }
  if (!resolution) return null;
  if (!resolution.place) return { kind: 'not-found', requestedName: resolution.requestedName };
  try {
    return {
      kind: 'resolved',
      weather: await fetchWeather(resolution.place),
      locationName: resolution.place.name,
    };
  } catch {
    return { kind: 'unavailable', requestedName: resolution.place.name };
  }
}
