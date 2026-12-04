import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildWidgetSnapshot, widgetHourIndex, widgetPlaceLabel } from './widget-snapshot';
import type { WeatherPayload } from './weather';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function filesUnder(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else out.push(full);
  }
  return out;
}

const forecast: WeatherPayload = {
  current: {
    time: '2026-11-28T12:00',
    temperature_2m: 9.2,
    apparent_temperature: 7.4,
    relative_humidity_2m: 80,
    precipitation: 0.4,
    weather_code: 61,
    wind_speed_10m: 12.4,
    wind_direction_10m: 315,
    pressure_msl: 1012.4,
    uv_index: 0.9,
  },
  hourly: {
    time: ['2026-11-28T10:00', '2026-11-28T11:00', '2026-11-28T12:00', '2026-11-28T13:00', '2026-11-28T14:00', '2026-11-28T15:00'],
    temperature_2m: [8, 8.5, 9.2, 9.4, 9.1, 8.8],
    precipitation_probability: [10, 20, 40, 55, 30, 15],
    visibility: [1500, 2000, 2500, 8000, 12000, 20000],
  },
  daily: {
    sunrise: ['2026-11-28T07:34'],
    sunset: ['2026-11-28T16:02'],
  },
  airQuality: { current: { us_aqi: 32 } },
};

describe('widget snapshot', () => {
  it('copies the current hour and the next three from the forecast already loaded', () => {
    const snapshot = buildWidgetSnapshot({
      weather: forecast,
      placeName: '  Paris  ',
      unit: 'celsius',
      locale: 'fr',
      fetchedAt: 1_700_000_000_000,
    });
    expect(snapshot.placeName).toBe('Paris');
    expect(snapshot.unit).toBe('celsius');
    expect(snapshot.temperatureC).toBe(9.2);
    expect(snapshot.feelsLikeC).toBe(7.4);
    expect(snapshot.humidity).toBe(80);
    expect(snapshot.windKmh).toBe(12.4);
    expect(snapshot.windDirectionDegrees).toBe(315);
    expect(snapshot.rainProbability).toBe(40);
    expect(snapshot.rainfallMm).toBe(0.4);
    expect(snapshot.uvIndex).toBe(0.9);
    expect(snapshot.pressureHpa).toBe(1012.4);
    expect(snapshot.visibilityKm).toBe(2.5);
    expect(snapshot.aqi).toBe(32);
    expect(snapshot.aqiLabel).toBe('Bon');
    expect(snapshot.condition).toBe('Pluie');
    expect(snapshot.sunrise).toBe('2026-11-28T07:34');
    expect(snapshot.sunset).toBe('2026-11-28T16:02');
    expect(snapshot.hourly.map((hour) => hour.time)).toEqual([
      '2026-11-28T12:00',
      '2026-11-28T13:00',
      '2026-11-28T14:00',
      '2026-11-28T15:00',
    ]);
    expect(widgetHourIndex(forecast.hourly?.time, '2026-11-28T12:00')).toBe(2);
  });

  it('does not include coordinates even when the caller knows them', () => {
    const snapshot = buildWidgetSnapshot({
      weather: forecast,
      placeName: 'Paris',
      unit: 'fahrenheit',
      locale: 'en',
      fetchedAt: 50,
    });
    const keys = JSON.stringify(snapshot);
    expect(keys).not.toMatch(/latitude|longitude|"lat"|"lon"/);
    expect(Object.keys(snapshot)).not.toContain('latitude');
    expect(Object.keys(snapshot)).not.toContain('longitude');
    expect(snapshot.fetchedAt).toBe(50);
    expect(snapshot.condition).toBe('Rain');
    expect(snapshot.aqiLabel).toBe('Good');
  });

  it('keeps missing statistics empty instead of inventing them', () => {
    const snapshot = buildWidgetSnapshot({
      weather: { current: { time: '2026-11-28T09:00' } },
      placeName: '',
      unit: 'celsius',
      locale: 'es',
      fetchedAt: Number.NaN,
    });
    expect(snapshot.placeName).toBe('');
    expect(snapshot.fetchedAt).toBe(0);
    expect(snapshot.temperatureC).toBeNull();
    expect(snapshot.pressureHpa).toBeNull();
    expect(snapshot.visibilityKm).toBeNull();
    expect(snapshot.aqi).toBeNull();
    expect(snapshot.aqiLabel).toBeNull();
    expect(snapshot.hourly).toEqual([]);
    expect(snapshot.condition).toBe('Variable');
    expect(snapshot.dewPointC).toBeNull();
    expect(snapshot.isDay).toBeNull();
  });

  it('copies provider dew point without deriving it', () => {
    const snapshot = buildWidgetSnapshot({
      weather: { current: { dew_point_2m: 11.4, temperature_2m: 20, relative_humidity_2m: 10, is_day: 1 } },
      placeName: 'Paris',
      unit: 'celsius',
      locale: 'en',
      fetchedAt: 10,
    });
    expect(snapshot.dewPointC).toBe(11.4);
    expect(snapshot.isDay).toBe(true);
    const source = readFileSync(path.join(projectRoot, 'src/lib/widget-snapshot.ts'), 'utf8');
    expect(source).not.toMatch(/calculateDewPoint|17\.62/);
  });

  it('copies hourly codes for the current hour and the following hours', () => {
    const snapshot = buildWidgetSnapshot({
      weather: {
        current: { time: '2026-11-28T12:30', weather_code: 2, is_day: 0 },
        hourly: {
          time: ['2026-11-28T11:00', '2026-11-28T12:00', '2026-11-28T13:00'],
          temperature_2m: [8, 9, 10],
          weather_code: [3, 2, 61],
          precipitation_probability: [1, 2, 3],
        },
      },
      placeName: 'Lyon',
      country: 'France',
      countryCode: 'FR',
      unit: 'celsius',
      locale: 'fr',
      fetchedAt: 10,
    });
    expect(snapshot.hourly.map((hour) => hour.weatherCode)).toEqual([2, 61]);
    expect(snapshot.hourly.map((hour) => hour.now)).toEqual([true, false]);
    expect(snapshot.isDay).toBe(false);
    expect(widgetPlaceLabel(snapshot.placeName, snapshot.country, snapshot.countryCode)).toBe('Lyon, France');
    expect(widgetPlaceLabel('London', 'United Kingdom', null)).toBe('London, UK');
    expect(widgetPlaceLabel('Madrid', null, null)).toBe('Madrid');
    expect(JSON.stringify(snapshot)).not.toMatch(/latitude|longitude/);
  });
});

describe('widget privacy boundary', () => {
  const widgetJava = path.join(projectRoot, 'android/app/src/main/java/io/github/sami_gor/daymark/widget');
  const forbidden = [
    'open-meteo.com',
    'HttpURLConnection',
    'JobScheduler',
    'JobService',
    'WorkManager',
    'LocationManager',
    'getLastKnownLocation',
    'ACCESS_BACKGROUND_LOCATION',
    'RECEIVE_BOOT_COMPLETED',
    'ACCESS_NETWORK_STATE',
    'putFloat',
    'KEY_LATITUDE',
    'KEY_LONGITUDE',
  ];

  it('does not fetch weather or store coordinates in the native widget', () => {
    const sources = filesUnder(widgetJava).filter((file) => file.endsWith('.java'));
    expect(sources.length).toBeGreaterThan(0);
    for (const file of sources) {
      const source = readFileSync(file, 'utf8');
      for (const token of forbidden) {
        expect(source.includes(token), `${path.basename(file)} contains ${token}`).toBe(false);
      }
    }
    const manifest = readFileSync(path.join(projectRoot, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('WeatherWidgetProvider');
    expect(manifest).not.toContain('WidgetRefreshJobService');
    expect(manifest).not.toContain('ACCESS_NETWORK_STATE');
    expect(manifest).not.toContain('RECEIVE_BOOT_COMPLETED');
    expect(manifest).not.toContain('ACCESS_BACKGROUND_LOCATION');
  });

  it('refreshes the widget timestamp only when a forecast loads', () => {
    const source = readFileSync(path.join(projectRoot, 'src/hooks/use-widget-forecast-sync.ts'), 'utf8');
    expect(source).toMatch(/setSavedAt\(Date\.now\(\)\)/);
    expect(source).toMatch(/\}, \[weather\]\)/);
    expect(source).not.toMatch(/setSavedAt\([^)]*(unit|locale|place)/);
  });

  it('pushes only the snapshot, with no web fetch or geolocation', () => {
    for (const relative of [
      'src/lib/widget-sync.ts',
      'src/lib/widget-snapshot.ts',
      'src/hooks/use-widget-forecast-sync.ts',
    ]) {
      const source = readFileSync(path.join(projectRoot, relative), 'utf8');
      expect(source).not.toMatch(/\bfetch\s*\(/);
      expect(source).not.toMatch(/geolocation/);
      expect(source).not.toMatch(/localStorage/);
      expect(source).not.toMatch(/latitude|longitude/);
    }
  });

  it('discloses the on-device widget snapshot in every privacy policy', () => {
    const pages: Array<[string, string]> = [
      ['src/pages/privacy.tsx', 'does not request your location'],
      ['src/pages/privacy-fr.tsx', 'ne demande pas votre position'],
      ['src/pages/privacy-es.tsx', 'No solicita tu ubicación'],
    ];
    for (const [relative, phrase] of pages) {
      const source = readFileSync(path.join(projectRoot, relative), 'utf8');
      expect(source).toContain(phrase);
      expect(source).toContain('Open-Meteo');
    }
  });
});
