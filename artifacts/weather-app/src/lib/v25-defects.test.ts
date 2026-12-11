import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DAYMARK_INTENTS,
  extractPlaceName,
  getSnowSummary,
  getWeekdaySummary,
  resolveIntentTranscript,
  resolveSpokenPlace,
  resolveWeekdayFromTranscript,
} from './weather-intents';
import type { WeatherPayload } from './weather';

const NOW = Date.UTC(2026, 8, 11, 12, 0); // Friday 11 September 2026.

const DAILY = {
  time: ['2026-09-11', '2026-09-12', '2026-09-13', '2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17'],
  weather_code: [3, 61, 0, 71, 1, 2, 3],
  temperature_2m_max: [19, 17, 21, 8, 16, 18, 20],
  temperature_2m_min: [11, 10, 12, 2, 9, 11, 13],
  precipitation_probability_max: [60, 90, 0, 70, 10, 20, 30],
};

function weather(overrides: Partial<WeatherPayload> = {}): WeatherPayload {
  return {
    latitude: 51.51,
    longitude: -0.13,
    timezone: 'Europe/London',
    timezone_abbreviation: 'BST',
    utc_offset_seconds: 3600,
    current: { time: '2026-09-11T13:00', temperature_2m: 18, weather_code: 3, precipitation: 0 },
    hourly: {},
    daily: DAILY,
    ...overrides,
  };
}

function dayNames(locale: 'en' | 'fr' | 'es'): string {
  return getWeekdaySummary(weather(), { locale, weekday: 6, now: NOW }).title;
}

afterEach(() => vi.unstubAllGlobals());

describe('V2.5 weekday queries', () => {
  it('resolves requested weekdays in all supported languages', () => {
    expect(resolveWeekdayFromTranscript('what about Monday')).toBe(1);
    expect(resolveWeekdayFromTranscript('et mardi ?')).toBe(2);
    expect(resolveWeekdayFromTranscript('el sábado')).toBe(6);
    expect(resolveWeekdayFromTranscript('rain tomorrow')).toBeNull();
  });

  it('uses the device-local calendar and returns the requested day, not today', () => {
    const response = getWeekdaySummary(weather(), { locale: 'en-GB', weekday: 6, now: NOW });
    expect(response.intent).toBe(DAYMARK_INTENTS.weekday);
    expect(response.data?.date).toBe('2026-09-12');
    expect(response.data?.high).toBe(17);
    expect(response.spokenText).toContain('Saturday');
    expect(response.spokenText).not.toContain('Today');
  });

  it('produces localized day titles in en, fr and es', () => {
    expect(dayNames('en')).toBe('Saturday');
    expect(dayNames('fr')).toBe('samedi');
    expect(dayNames('es')).toBe('sábado');
  });

  it('explains when a requested date is outside the forecast range', () => {
    const short = weather({
      daily: { ...DAILY, time: DAILY.time.slice(0, 3) },
    });
    const response = getWeekdaySummary(short, { locale: 'en-GB', weekday: 1, now: NOW });
    expect(response.data?.available).toBe(false);
    expect(response.data?.date).toBe('2026-09-14');
    expect(response.spokenText.toLowerCase()).toContain('outside');
  });
});

describe('V2.5 snow queries', () => {
  it('distinguishes snow, rain, mixed precipitation and no snow', () => {
    const snow = getSnowSummary(weather({
      current: { time: '2026-09-11T13:00', weather_code: 73, snowfall: 1.2, rain: 0, showers: 0 },
    }), { locale: 'en-GB', now: NOW });
    expect(snow.data?.kind).toBe('snow');
    expect(snow.spokenText).toContain('snowing');

    const rain = getSnowSummary(weather({
      current: { time: '2026-09-11T13:00', weather_code: 61, snowfall: 0, rain: 1.0, showers: 0 },
    }), { locale: 'en-GB', now: NOW });
    expect(rain.data?.kind).toBe('rain');
    expect(rain.spokenText).toContain('not snowing');

    const mixed = getSnowSummary(weather({
      current: { time: '2026-09-11T13:00', weather_code: 73, snowfall: 1.2, rain: 0.4, showers: 0 },
    }), { locale: 'en-GB', now: NOW });
    expect(mixed.data?.kind).toBe('mixed');
    expect(mixed.spokenText).toContain('snowing and raining');

    const none = getSnowSummary(weather({
      current: { time: '2026-09-11T13:00', weather_code: 3, snowfall: 0, rain: 0, showers: 0 },
    }), { locale: 'en-GB', now: NOW });
    expect(none.data?.kind).toBe('none');
  });

  it.each(['en', 'fr', 'es'] as const)('localizes snow, rain, mixed and no-snow answers in %s', (locale) => {
    const snow = weather({
      current: { time: '2026-09-11T13:00', weather_code: 73, snowfall: 1.2, rain: 0, showers: 0 },
    });
    const rain = weather({
      current: { time: '2026-09-11T13:00', weather_code: 61, snowfall: 0, rain: 1.0, showers: 0 },
    });
    const mixed = weather({
      current: { time: '2026-09-11T13:00', weather_code: 73, snowfall: 1.2, rain: 0.4, showers: 0 },
    });
    const none = weather({
      current: { time: '2026-09-11T13:00', weather_code: 3, snowfall: 0, rain: 0, showers: 0 },
    });
    expect(getSnowSummary(snow, { locale }).title).toBe(locale === 'en' ? 'Snow' : locale === 'fr' ? 'Neige' : 'Nieve');
    expect(getSnowSummary(snow, { locale }).data?.kind).toBe('snow');
    expect(getSnowSummary(rain, { locale }).data?.kind).toBe('rain');
    expect(getSnowSummary(mixed, { locale }).data?.kind).toBe('mixed');
    expect(getSnowSummary(none, { locale }).data?.kind).toBe('none');
    for (const response of [snow, rain, mixed, none].map((payload) => getSnowSummary(payload, { locale }))) {
      expect(response.spokenText.length).toBeGreaterThan(0);
      expect(response.spokenText).not.toContain('undefined');
    }
  });

  it('reports unavailable data instead of claiming no snow', () => {
    const response = getSnowSummary(weather({ current: {}, hourly: {} }), { locale: 'en-GB' });
    expect(response.data?.available).toBe(false);
    expect(response.spokenText).toContain('unavailable');
  });

  it('routes snow transcript requests to the snow intent', () => {
    expect(resolveIntentTranscript('will it snow?')).toBe(DAYMARK_INTENTS.snow);
    expect(resolveIntentTranscript('va-t-il neiger ?')).toBe(DAYMARK_INTENTS.snow);
    expect(resolveIntentTranscript('¿va a nevar?')).toBe(DAYMARK_INTENTS.snow);
  });
});

describe('V2.5 spoken place names', () => {
  it('extracts Uxbridge, Paris and Madrid without falling back to London', () => {
    expect(extractPlaceName("what's the weather in Uxbridge?")).toBe('uxbridge');
    expect(extractPlaceName('meteo a Paris')).toBe('paris');
    expect(extractPlaceName('tiempo en Madrid')).toBe('madrid');
    expect(extractPlaceName('weather for the next few hours')).toBeNull();
  });

  it.each([
    ['en-GB', 'weather in Uxbridge', 'Uxbridge'],
    ['fr-FR', 'météo à Paris', 'Paris'],
    ['es-ES', 'tiempo en Madrid', 'Madrid'],
  ])('passes %s place names to the existing geocoding service', async (locale, question, name) => {
    const expected = name.toLowerCase();
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(decodeURIComponent(url)).toContain(`name=${expected}`);
      return {
        ok: true,
        headers: { get: () => null },
        text: async () => JSON.stringify({
          results: [{ name, latitude: 51.54, longitude: -0.48, country: 'Test' }],
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const resolved = await resolveSpokenPlace(question, locale);
    expect(resolved?.requestedName).toBe(expected);
    expect(resolved?.place?.name).toBe(name);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
