import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Place } from '@/lib/weather';
import {
  PLACE_STORAGE_KEY,
  roundCoordinate,
  clearStoredPlace,
  readStoredPlace,
  resolveStoredPlace,
  serializePlace,
  storePlace,
} from '@/lib/place-preference';

/*
 * Regression cover for the 9 December 2026 device finding: a city the user
 * asked for by voice (Paris) was replaced by the default London as soon as the
 * app cold-started from the home-screen widget. The chosen place is now kept in
 * localStorage, so these tests pin both the accepted shape and the refusal of
 * anything that could not be turned back into a forecast request.
 */
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const PARIS: Place = {
  name: 'Paris',
  country: 'France',
  admin1: 'Île-de-France',
  latitude: 48.853,
  longitude: 2.349,
  countryCode: 'FR',
  timezone: 'Europe/Paris',
};

describe('stored place preference', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('round-trips a place through storage and back', () => {
    expect(resolveStoredPlace(serializePlace(PARIS))).toEqual(PARIS);
  });

  it('clears the saved place without touching anything else', () => {
    const store = new Map<string, string>([
      [PLACE_STORAGE_KEY, serializePlace(PARIS)],
      ['daymark.unit', 'F'],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });

    clearStoredPlace();
    expect(readStoredPlace()).toBeNull();
    expect([...store.keys()]).toEqual(['daymark.unit']);
  });

  it('keeps only the place identity, never a payload or query', () => {
    const raw = serializePlace(PARIS);
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual([
      'admin1',
      'country',
      'countryCode',
      'latitude',
      'longitude',
      'name',
      'timezone',
    ]);
    expect(raw).not.toMatch(/transcript|query|weather|temp/i);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty string', ''],
    ['not json', '{'],
    ['a json scalar', '42'],
    ['an empty object', '{}'],
    ['a missing name', '{"latitude":1,"longitude":2}'],
    ['a blank name', '{"name":"  ","latitude":1,"longitude":2}'],
    ['a numeric name', '{"name":5,"latitude":1,"longitude":2}'],
    ['a missing latitude', '{"name":"Paris","longitude":2}'],
    ['a string latitude', '{"name":"Paris","latitude":"48.8","longitude":2}'],
    ['latitude out of range', '{"name":"Paris","latitude":90.1,"longitude":2}'],
    ['longitude out of range', '{"name":"Paris","latitude":48.8,"longitude":-180.1}'],
    ['a NaN coordinate', '{"name":"Paris","latitude":null,"longitude":2}'],
  ])('rejects %s', (_label, raw) => {
    expect(resolveStoredPlace(raw as string | null | undefined)).toBeNull();
  });

  it('drops optional fields that are not usable strings', () => {
    const place = resolveStoredPlace(
      JSON.stringify({ name: ' Paris ', latitude: 48.8, longitude: 2.3, country: 7, timezone: '   ' }),
    );
    expect(place).toEqual({ name: 'Paris', latitude: 48.8, longitude: 2.3 });
  });

  it('rounds coordinates to three decimals so a raw fix cannot round-trip', () => {
    expect(roundCoordinate(48.8534105)).toBe(48.853);
    expect(roundCoordinate(2.3488009)).toBe(2.349);
    expect(roundCoordinate(-0.0004)).toBe(0);
    const stored = JSON.parse(
      serializePlace({ name: 'Paris', latitude: 48.8534105, longitude: 2.3488009 }),
    );
    expect(stored.latitude).toBe(48.853);
    expect(stored.longitude).toBe(2.349);
    expect(JSON.stringify(stored)).not.toContain('48.8534');
  });

  it('reads what was written and clears it again', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });

    storePlace(PARIS);
    expect(store.get(PLACE_STORAGE_KEY)).toContain('"Paris"');
    expect(readStoredPlace()).toEqual(PARIS);

    clearStoredPlace();
    expect(readStoredPlace()).toBeNull();
  });

  it('stays silent when storage is unavailable or throws', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(readStoredPlace()).toBeNull();
    expect(() => storePlace(PARIS)).not.toThrow();
    expect(() => clearStoredPlace()).not.toThrow();

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    });
    expect(readStoredPlace()).toBeNull();
    expect(() => storePlace(PARIS)).not.toThrow();
  });

  it('is wired into both explicit selection paths and the first load', () => {
    const app = readFileSync(path.join(projectRoot, 'src/App.tsx'), 'utf8');
    // Seed the first render from storage instead of the hard-coded default.
    expect(app).toContain('useState<Place>(() => readStoredPlace() ?? LONDON)');
    // A search selection and a spoken selection both persist.
    expect(app).toContain('storePlace(nextPlace)');
    expect(app).toContain('storePlace(spokenPlace)');
    // The first forecast request uses the restored place, not LONDON.
    expect(app).toContain('void loadWeather(initialPlace)');
    expect(app).not.toContain('void loadWeather(LONDON)');
  });
});
