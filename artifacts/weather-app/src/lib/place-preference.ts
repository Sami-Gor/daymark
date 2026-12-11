import type { Place } from '@/lib/weather';

/*
 * The last city the user chose on purpose, by search or by voice.
 *
 * The app opens on London when nothing is stored and never asks for a location
 * on load (DAYMARK-SEC-002). Without this preference a cold start — including
 * the cold start a tap on the home-screen widget causes — silently replaced the
 * city the user had picked with the default, so the widget came back showing a
 * different place from the one the user had asked for.
 *
 * Only the place identity is kept: one small JSON object under
 * `daymark.place`, written solely when the user picks a city by search or by
 * voice. It is never written for the default city, for a place restored from
 * storage, or for a fix that came from the device location. Coordinates are
 * rounded to three decimals (about 110 m) before they are written, so a value
 * read back from the geocoder can never round-trip the raw device fix.
 * Weather payloads, transcripts and search queries are never stored here,
 * mirroring the unit and language preferences in lib/unit-preference.ts and
 * lib/i18n.ts.
 */
export const PLACE_STORAGE_KEY = 'daymark.place';

const MAX_FIELD_LENGTH = 120;

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_FIELD_LENGTH) return undefined;
  return trimmed;
}

function coordinate(value: unknown, limit: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < -limit || value > limit) return null;
  return value;
}

/** A place is only accepted when it can be used to ask for a forecast again. */
export function resolveStoredPlace(raw: string | null | undefined): Place | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  const name = optionalString(record.name);
  const latitude = coordinate(record.latitude, 90);
  const longitude = coordinate(record.longitude, 180);
  if (!name || latitude === null || longitude === null) return null;
  const place: Place = { name, latitude, longitude };
  const country = optionalString(record.country);
  if (country) place.country = country;
  const admin1 = optionalString(record.admin1);
  if (admin1) place.admin1 = admin1;
  const countryCode = optionalString(record.countryCode);
  if (countryCode) place.countryCode = countryCode;
  const timezone = optionalString(record.timezone);
  if (timezone) place.timezone = timezone;
  return place;
}

/** Three decimals is ~110 m at the equator: enough to re-request a city forecast. */
export function roundCoordinate(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function serializePlace(place: Place): string {
  return JSON.stringify({
    name: place.name,
    country: place.country,
    admin1: place.admin1,
    latitude: roundCoordinate(place.latitude),
    longitude: roundCoordinate(place.longitude),
    countryCode: place.countryCode,
    timezone: place.timezone,
  });
}

export function readStoredPlace(): Place | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return resolveStoredPlace(localStorage.getItem(PLACE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storePlace(place: Place): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PLACE_STORAGE_KEY, serializePlace(place));
    }
  } catch {
    // Display preference only — ignore storage failures (private mode, etc.).
  }
}

export function clearStoredPlace(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(PLACE_STORAGE_KEY);
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
}
