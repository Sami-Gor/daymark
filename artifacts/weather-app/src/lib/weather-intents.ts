import {
  addCalendarDays,
  airLevel,
  compareLocationTimes,
  displayTempWithUnit,
  formatLocationDate,
  formatLocationTime,
  getCurrentLocationTime,
  getLocationClockReading,
  getLocationLocalDate,
  getSunProtectionWindow,
  searchPlaces,
  temperaturePhrase,
  uvLevel,
  uvValue,
  weatherCopy,
  type Place,
  type Unit,
  type WeatherPayload,
} from './weather';
import { getWeatherAlerts } from './weather-alerts';
import { resolveLocale, translate, type Translate, type TranslationKey } from './i18n';

/*
 * Daymark agent-compatible weather intent layer (localized).
 *
 * Pipeline (adapters intentionally not implemented yet):
 *
 *   Open-Meteo -> lib/weather.ts -> lib/weather-intents.ts
 *     -> DaymarkIntentResponse -> adapter
 *     -> browser voice / Siri / Alexa / Android / future agent
 *
 * Intent IDs are language-independent and stable. Only user-facing text is
 * translated, via the `locale` in IntentContext (browser/device locale by
 * default at the call site). This module stays pure: no React, DOM, speech,
 * network, storage or logging.
 */

export const DAYMARK_INTENTS = {
  today: 'daymark.today',
  current: 'daymark.current',
  rain: 'daymark.rain',
  snow: 'daymark.snow',
  wind: 'daymark.wind',
  uv: 'daymark.uv',
  airQuality: 'daymark.air_quality',
  alerts: 'daymark.alerts',
  hours: 'daymark.hours',
  tomorrow: 'daymark.tomorrow',
  weekday: 'daymark.weekday',
} as const;

export type DaymarkIntentId = (typeof DAYMARK_INTENTS)[keyof typeof DAYMARK_INTENTS];

export type IntentPriority = 'low' | 'normal' | 'high';

export type IntentData = string | number | boolean | null | IntentData[] | { [key: string]: IntentData };

export type DaymarkIntentResponse = {
  intent: DaymarkIntentId;
  /** All intents answered by this response (compound questions return several). */
  intents?: DaymarkIntentId[];
  title: string;
  spokenText: string;
  displayText: string;
  priority: IntentPriority;
  data?: { [key: string]: IntentData };
};

export type IntentContext = {
  locationName?: string | null;
  localTime?: string | null;
  /**
   * Epoch milliseconds used to resolve the location's current local day.
   * Defaults to Date.now(). Tests and future adapters can pin it without
   * changing the payload or the device timezone.
   */
  now?: number | null;
  /**
   * Requested calendar weekday, 0 = Sunday … 6 = Saturday. The caller resolves
   * this from the transcript; getWeekdaySummary maps it from the device's local
   * calendar date to the matching forecast row.
   */
  weekday?: number | null;
  unit?: Unit;
  locale?: string | string[] | null;
};

const DEFAULT_UNIT: Unit = 'celsius';

function translator(context: IntentContext): { t: Translate; locale: ReturnType<typeof resolveLocale> } {
  const locale = resolveLocale(context.locale);
  return { locale, t: (key: TranslationKey, params) => translate(locale, key, params) };
}

export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const WEEKDAY_ALIASES: ReadonlyArray<readonly [WeekdayIndex, readonly string[]]> = [
  [0, ['sunday', 'dimanche', 'domingo']],
  [1, ['monday', 'lundi', 'lunes']],
  [2, ['tuesday', 'mardi', 'martes']],
  [3, ['wednesday', 'mercredi', 'miercoles']],
  [4, ['thursday', 'jeudi', 'jueves']],
  [5, ['friday', 'vendredi', 'viernes']],
  [6, ['saturday', 'samedi', 'sabado']],
];

export function normalizeWeekdayIndex(value: number | null | undefined): WeekdayIndex | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 6) return null;
  return value as WeekdayIndex;
}

/** Resolve a weekday name in English, French or Spanish (accent-insensitive). */
export function resolveWeekdayFromTranscript(transcript: string | null | undefined): WeekdayIndex | null {
  if (!transcript) return null;
  const normalized = ` ${normalizeTranscript(transcript)} `;
  for (const [index, aliases] of WEEKDAY_ALIASES) {
    if (aliases.some((alias) => normalized.includes(` ${alias} `))) return index;
  }
  return null;
}

const PLACE_STOP_WORDS = new Set([
  'a', 'an', 'the', 'in', 'at', 'for', 'near', 'of', 'to', 'from',
  'what', 'whats', 'is', 'it', 'like', 'how', 'weather', 'forecast',
  'today', 'tomorrow', 'now', 'next', 'few', 'hours', 'this', 'that',
  'please', 'rain', 'snow', 'wind', 'temperature', 'temperatures',
  'meteo', 'temps', 'quel', 'quelle', 'fait', 'il', 'demain',
  'aujourdhui', 'prochaines', 'heures', 'tiempo', 'clima', 'hace',
  'manana', 'hoy', 'proximas', 'horas', 'pronostico',
  'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche',
  'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]);

/*
 * Recognition keeps apostrophes ("what's"), while the stop-word list is written
 * without them ("whats"). Comparing the apostrophe-stripped form as well means a
 * contraction can never be mistaken for a place name.
 */
function isPlaceStopWord(word: string): boolean {
  return PLACE_STOP_WORDS.has(word) || PLACE_STOP_WORDS.has(word.replace(/'/g, ''));
}

function cleanPlaceName(raw: string): string | null {
  const words = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
  while (words.length && isPlaceStopWord(words[0])) words.shift();
  while (words.length && isPlaceStopWord(words[words.length - 1])) words.pop();
  if (!words.length || words.every(isPlaceStopWord)) return null;
  const value = words.join(' ');
  return /^[a-z][a-z' -]+$/.test(value) ? value : null;
}

/**
 * A place reference carries how confident the extractor is:
 *
 * - `confident: true` — the speaker used a preposition ("weather in Paris"), so
 *   an unresolved name is a real error worth reporting.
 * - `confident: false` — the name was inferred from word order alone, which can
 *   also match a fragment of the question itself ("what's the weather"). An
 *   unresolved low-confidence reference must never block a normal weather
 *   answer for the user's current location.
 */
export type SpokenPlaceReference = {
  name: string;
  confident: boolean;
};

type PlacePattern = { pattern: RegExp; confident: boolean };

const PLACE_PATTERNS: PlacePattern[] = [
  {
    pattern: /\b(?:in|at|for|near|a|pour|en|para|de)\s+([a-z][a-z' -]{1,60})$/,
    confident: true,
  },
  {
    pattern: /^([a-z][a-z' -]{1,60}?)\s+(?:weather|forecast|meteo|tiempo|pronostico)\b/,
    confident: false,
  },
];

/**
 * Extract a place named in a transcript together with how it was found.
 * This is deliberately conservative: a failed extraction returns null, which
 * lets the caller keep the selected location. A recognised place is never
 * replaced by the default.
 */
export function extractPlaceReference(transcript: string | null | undefined): SpokenPlaceReference | null {
  if (!transcript) return null;
  const normalized = normalizeTranscript(transcript);
  if (!normalized) return null;
  for (const { pattern, confident } of PLACE_PATTERNS) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const name = cleanPlaceName(match[1]);
    if (!name) continue;
    // A contraction that survived the stop-word pass ("what's") is a fragment
    // of the question, not a place. Only the word-order heuristic is exposed to
    // this; a prepositional name may legitimately contain an apostrophe.
    if (!confident && name.includes("'")) continue;
    return { name, confident };
  }
  return null;
}

/** Extract a place explicitly named in a transcript (name only). */
export function extractPlaceName(transcript: string | null | undefined): string | null {
  return extractPlaceReference(transcript)?.name ?? null;
}

export type SpokenPlaceResolution = {
  requestedName: string;
  /** False when the name was inferred from word order rather than a preposition. */
  confident: boolean;
  /** Null means geocoding found no result; the caller must not substitute London. */
  place: Place | null;
};

/**
 * Resolve a spoken place through the same Open-Meteo geocoding service used by
 * the visible location search. Network failures propagate to the caller so it
 * can report an honest unavailable response rather than falling back silently.
 */
export async function resolveSpokenPlace(
  transcript: string | null | undefined,
  locale: string | string[] | null | undefined,
  options: { signal?: AbortSignal } = {},
): Promise<SpokenPlaceResolution | null> {
  const reference = extractPlaceReference(transcript);
  if (!reference) return null;
  const requestedName = reference.name;
  const results = await searchPlaces(requestedName, {
    count: 5,
    language: resolveLocale(locale),
    signal: options.signal,
  });
  if (!results.length) return { requestedName, confident: reference.confident, place: null };
  const exact = results.find((result) => result.name.toLowerCase() === requestedName);
  return { requestedName, confident: reference.confident, place: exact ?? results[0] };
}

/* One clock reading per response, so midnight cannot split an answer. */
function resolveIntentNow(context: IntentContext): number {
  return typeof context.now === 'number' && Number.isFinite(context.now) ? context.now : Date.now();
}

function withResolvedNow(context: IntentContext): IntentContext {
  return typeof context.now === 'number' && Number.isFinite(context.now) ? context : { ...context, now: resolveIntentNow(context) };
}

/*
 * "Now" in the forecast location, used for every calendar-day decision.
 *
 * The provider's `timezone=auto` response carries the location's IANA zone and
 * `utc_offset_seconds`. Prefer a wall clock derived from that zone and the
 * current instant so a stale payload (for example one fetched before local
 * midnight) cannot move "today" or "tomorrow" onto the wrong date. Only when
 * the payload has no usable zone do we fall back to the provider's own
 * `current.time`, then to a caller-supplied location-local time.
 */
function locationDayContext(
  weather: WeatherPayload,
  context: IntentContext,
): { currentTime: string | null; today: string | null } {
  const now = resolveIntentNow(context);
  const reading = getLocationClockReading(weather, now);
  const currentTime = reading?.time
    ?? getCurrentLocationTime(weather.current?.time, weather, now)
    ?? context.localTime
    ?? null;
  return { currentTime, today: reading?.date ?? getLocationLocalDate(currentTime) };
}

/* Index of the forecast day whose location-local date is `date`, or -1. */
function dailyIndexForDate(weather: WeatherPayload, date: string | null): number {
  if (!date) return -1;
  const times = weather.daily?.time ?? [];
  return times.findIndex((time) => getLocationLocalDate(time) === date);
}

function convertTemperature(value: number | null | undefined, unit: Unit): number | null {
  if (value == null || Number.isNaN(value)) return null;
  const converted = unit === 'fahrenheit' ? (value * 9) / 5 + 32 : value;
  return Math.round(converted);
}

function spokenTemperature(value: number | null | undefined, unit: Unit, locale: ReturnType<typeof resolveLocale>): string | null {
  if (value == null || Number.isNaN(value)) return null;
  return temperaturePhrase(value, unit, locale);
}

function clockLabel(value: string | null | undefined, context: IntentContext): string | null {
  return value ? formatLocationTime(value, resolveLocale(context.locale)) : null;
}

function unavailableResponse(
  intent: DaymarkIntentId,
  title: string,
  spokenText: string,
  displayText: string,
): DaymarkIntentResponse {
  return { intent, title, spokenText, displayText, priority: 'low', data: { available: false } };
}

function isWetCode(code: number | null | undefined): boolean {
  return code != null && code >= 51;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isSnowCode(code: number | null | undefined): boolean {
  return code != null && ((code >= 71 && code <= 77) || code === 85 || code === 86);
}

function isRainCode(code: number | null | undefined): boolean {
  return code != null && ((code >= 51 && code <= 67) || (code >= 80 && code <= 82));
}

function precipitationKind(snow: number | null, rain: number | null, snowCode: boolean, rainCode: boolean): 'snow' | 'rain' | 'mixed' | 'none' | null {
  if (snow != null && snow > 0) return rain != null && rain > 0 ? 'mixed' : 'snow';
  if (rain != null && rain > 0) return snowCode ? 'mixed' : 'rain';
  if (snowCode && rainCode) return 'mixed';
  if (snowCode) return 'snow';
  if (rainCode) return 'rain';
  if (snow != null || rain != null) return 'none';
  return null;
}

/* Translation key for the adjective form: "rainy", not "looks rain". */
function conditionAdjectiveKey(code: number | null | undefined): TranslationKey | null {
  if (code == null) return null;
  if (code === 0) return 'condition.adjective.clear';
  if (code === 1 || code === 2) return 'condition.adjective.mostlyClear';
  if (code === 3) return 'condition.adjective.overcast';
  if (code === 45 || code === 48) return 'condition.adjective.misty';
  if (code >= 51 && code <= 57) return 'condition.adjective.drizzly';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'condition.adjective.rainy';
  if (code >= 71 && code <= 77) return 'condition.adjective.snowy';
  if (code === 85 || code === 86) return 'condition.adjective.snowy';
  if (code >= 95) return 'condition.adjective.stormy';
  return 'condition.adjective.changeable';
}

export function getCurrentConditions(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t, locale } = translator(context);
  const unit = context.unit ?? DEFAULT_UNIT;
  const place = context.locationName?.trim() ?? '';
  const current = weather.current ?? {};
  const temperature = convertTemperature(current.temperature_2m, unit);
  if (temperature == null) {
    return unavailableResponse(
      DAYMARK_INTENTS.current,
      t('intent.title.current'),
      place ? t('intent.current.unavailableFor', { place }) : t('intent.current.unavailable'),
      t('intent.current.unavailable'),
    );
  }

  const feels = convertTemperature(current.apparent_temperature, unit);
  const temperatureText = spokenTemperature(current.temperature_2m, unit, locale) ?? '';
  const feelsText = spokenTemperature(current.apparent_temperature, unit, locale);
  const code = current.weather_code;
  const condition = code == null ? null : weatherCopy(code, locale);
  const adjectiveKey = conditionAdjectiveKey(code);
  const adjective = adjectiveKey ? t(adjectiveKey) : null;
  const where = place ? t('intent.place', { place }) : '';
  const hasFeels = feels != null && feels !== temperature;
  let spoken: string;
  if (adjective && hasFeels) spoken = t('intent.current.conditionFeels', { temp: temperatureText, place: where, condition: adjective, feels: feelsText ?? '' });
  else if (adjective) spoken = t('intent.current.condition', { temp: temperatureText, place: where, condition: adjective });
  else if (hasFeels) spoken = t('intent.current.feels', { temp: temperatureText, place: where, feels: feelsText ?? '' });
  else spoken = t('intent.current.base', { temp: temperatureText, place: where });
  if (current.precipitation != null && current.precipitation > 0) spoken += t('intent.current.raining');

  const displayParts = [t('intent.current.displayCondition', { temp: displayTempWithUnit(current.temperature_2m, unit), condition: condition ?? '—' })];
  if (hasFeels) displayParts.push(`${t('current.feelsLike')} ${displayTempWithUnit(current.apparent_temperature, unit)}`);

  return {
    intent: DAYMARK_INTENTS.current,
    title: t('intent.title.current'),
    spokenText: spoken,
    displayText: displayParts.join(' · '),
    priority: 'normal',
    data: {
      available: true,
      temperature,
      feelsLike: feels,
      unit,
      condition: condition ?? null,
      weatherCode: code ?? null,
      humidity: current.relative_humidity_2m ?? null,
      precipitationMm: current.precipitation ?? null,
    },
  };
}

export function getRainSummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t } = translator(context);
  const hourly = weather.hourly ?? {};
  const times = hourly.time ?? [];
  const probabilities = hourly.precipitation_probability ?? [];
  const { currentTime, today: locationToday } = locationDayContext(weather, context);
  const referenceTime = currentTime ?? times[0] ?? null;
  const today = locationToday ?? getLocationLocalDate(referenceTime);
  const rainingNow = (weather.current?.precipitation ?? 0) > 0;

  let maxProbability = -1;
  let peakTime: string | null = null;
  let firstLikelyTime: string | null = null;
  let known = 0;
  for (let index = 0; index < times.length; index += 1) {
    const time = times[index];
    const probability = probabilities[index];
    if (!time || probability == null || Number.isNaN(probability)) continue;
    if (today && getLocationLocalDate(time) !== today) continue;
    if (referenceTime && compareLocationTimes(time, referenceTime) < 0) continue;
    known += 1;
    if (probability > maxProbability) {
      maxProbability = probability;
      peakTime = time;
    }
    if (firstLikelyTime == null && probability >= 40) firstLikelyTime = time;
  }

  if (!known) {
    return unavailableResponse(
      DAYMARK_INTENTS.rain,
      t('intent.title.rain'),
      t('intent.rain.unavailable'),
      t('intent.rain.dataUnavailable'),
    );
  }

  const peakLabel = clockLabel(peakTime, context);
  const roundedMax = Math.round(maxProbability);
  const data = {
    available: true,
    rainingNow,
    expected: maxProbability >= 20,
    maxProbability: roundedMax,
    peakTime: peakTime ?? null,
    likelyTime: firstLikelyTime ?? null,
  };

  if (rainingNow) {
    return {
      intent: DAYMARK_INTENTS.rain,
      title: t('intent.title.rain'),
      spokenText: maxProbability >= 40 && peakLabel
        ? t('intent.rain.rainingNowMore', { time: peakLabel })
        : t('intent.rain.rainingNow'),
      displayText: peakLabel
        ? `${t('intent.rain.displayRainingNow')} · ${t('intent.rain.displayPeak', { percent: roundedMax, time: peakLabel })}`
        : t('intent.rain.displayRainingNow'),
      priority: maxProbability >= 70 ? 'high' : 'normal',
      data,
    };
  }

  if (maxProbability >= 40) {
    return {
      intent: DAYMARK_INTENTS.rain,
      title: t('intent.title.rain'),
      spokenText: peakLabel
        ? t('intent.rain.likely', { time: peakLabel, percent: roundedMax })
        : t('intent.rain.likelyNoTime', { percent: roundedMax }),
      displayText: peakLabel
        ? t('intent.rain.displayLikely', { time: peakLabel, percent: roundedMax })
        : t('intent.rain.displayLikelyNoTime', { percent: roundedMax }),
      priority: maxProbability >= 70 ? 'high' : 'normal',
      data,
    };
  }

  if (maxProbability >= 20) {
    return {
      intent: DAYMARK_INTENTS.rain,
      title: t('intent.title.rain'),
      spokenText: peakLabel
        ? t('intent.rain.possible', { time: peakLabel, percent: roundedMax })
        : t('intent.rain.possibleNoTime', { percent: roundedMax }),
      displayText: peakLabel
        ? t('intent.rain.displayPossible', { time: peakLabel, percent: roundedMax })
        : t('intent.rain.displayPossibleNoTime', { percent: roundedMax }),
      priority: 'normal',
      data,
    };
  }

  return {
    intent: DAYMARK_INTENTS.rain,
    title: t('intent.title.rain'),
    spokenText: t('intent.rain.none'),
    displayText: t('intent.rain.displayNone'),
    priority: 'low',
    data,
  };
}

export function getSnowSummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t } = translator(context);
  const current = weather.current ?? {};
  const currentSnow = finiteNumber(current.snowfall);
  const currentRainValues = [finiteNumber(current.rain), finiteNumber(current.showers)].filter((value): value is number => value != null);
  const currentRain = currentRainValues.length ? currentRainValues.reduce((total, value) => total + value, 0) : null;
  const currentKind = precipitationKind(currentSnow, currentRain, isSnowCode(current.weather_code), isRainCode(current.weather_code));
  const currentData = {
    available: true,
    kind: currentKind,
    now: true,
    snowfallCm: currentSnow,
    rainMm: currentRain,
  };

  if (currentKind === 'none') {
    return {
      intent: DAYMARK_INTENTS.snow,
      title: t('intent.title.snow'),
      spokenText: t('intent.snow.none'),
      displayText: t('intent.snow.displayNone'),
      priority: 'low',
      data: { available: true, kind: 'none', now: true, expected: false, snowfallCm: currentSnow, rainMm: currentRain },
    };
  }

  if (currentKind === 'snow' || currentKind === 'mixed' || currentKind === 'rain') {
    const spoken = currentKind === 'snow'
      ? t('intent.snow.now')
      : currentKind === 'mixed'
        ? t('intent.snow.mixedNow')
        : t('intent.snow.rainOnlyNow');
    const display = currentKind === 'snow'
      ? t('intent.snow.displayNow')
      : currentKind === 'mixed'
        ? t('intent.snow.displayMixedNow')
        : t('intent.snow.displayRainOnlyNow');
    return {
      intent: DAYMARK_INTENTS.snow,
      title: t('intent.title.snow'),
      spokenText: spoken,
      displayText: display,
      priority: currentKind === 'mixed' ? 'high' : 'normal',
      data: currentData,
    };
  }

  const hourly = weather.hourly ?? {};
  const times = hourly.time ?? [];
  const { currentTime, today } = locationDayContext(weather, context);
  const referenceTime = currentTime ?? times[0] ?? null;
  let snowTotal = 0;
  let rainTotal = 0;
  let snowKnown = false;
  let rainKnown = false;
  let snowCodeSeen = false;
  let rainCodeSeen = false;
  for (let index = 0; index < times.length; index += 1) {
    const time = times[index];
    if (!time) continue;
    if (today && getLocationLocalDate(time) !== today) continue;
    if (referenceTime && compareLocationTimes(time, referenceTime) < 0) continue;
    const snow = finiteNumber(hourly.snowfall?.[index]);
    if (snow != null) {
      snowKnown = true;
      snowTotal += snow;
    }
    for (const value of [finiteNumber(hourly.rain?.[index]), finiteNumber(hourly.showers?.[index])]) {
      if (value != null) {
        rainKnown = true;
        rainTotal += value;
      }
    }
    snowCodeSeen = snowCodeSeen || isSnowCode(hourly.weather_code?.[index]);
    rainCodeSeen = rainCodeSeen || isRainCode(hourly.weather_code?.[index]);
  }

  const kind = precipitationKind(
    snowKnown ? snowTotal : null,
    rainKnown ? rainTotal : null,
    snowCodeSeen,
    rainCodeSeen,
  );
  if (kind == null) {
    return unavailableResponse(
      DAYMARK_INTENTS.snow,
      t('intent.title.snow'),
      t('intent.snow.unavailable'),
      t('intent.snow.displayUnavailable'),
    );
  }

  if (kind === 'none') {
    return {
      intent: DAYMARK_INTENTS.snow,
      title: t('intent.title.snow'),
      spokenText: t('intent.snow.none'),
      displayText: t('intent.snow.displayNone'),
      priority: 'low',
      data: { available: true, kind, now: false, expected: false, snowfallCm: snowKnown ? snowTotal : null, rainMm: rainKnown ? rainTotal : null },
    };
  }

  return {
    intent: DAYMARK_INTENTS.snow,
    title: t('intent.title.snow'),
    spokenText: kind === 'snow'
      ? t('intent.snow.expected')
      : kind === 'mixed'
        ? t('intent.snow.mixedExpected')
        : t('intent.snow.rainOnlyExpected'),
    displayText: kind === 'snow'
      ? t('intent.snow.displayExpected')
      : kind === 'mixed'
        ? t('intent.snow.displayMixedExpected')
        : t('intent.snow.displayRainOnlyExpected'),
    priority: kind === 'snow' || kind === 'mixed' ? 'high' : 'normal',
    data: { available: true, kind, now: false, expected: true, snowfallCm: snowKnown ? snowTotal : null, rainMm: rainKnown ? rainTotal : null },
  };
}

export function getWindSummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t } = translator(context);
  const rawSpeed = weather.current?.wind_speed_10m;
  const rawGusts = weather.current?.wind_gusts_10m;
  const rawDirection = weather.current?.wind_direction_10m;
  // Third-party payloads are schema-validated at the network boundary, but a
  // non-number must never be rounded into a fabricated value here either.
  const speed = typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) ? rawSpeed : null;
  const gusts = typeof rawGusts === 'number' && Number.isFinite(rawGusts) ? rawGusts : null;
  const direction = typeof rawDirection === 'number' && Number.isFinite(rawDirection) ? rawDirection : null;

  if (speed == null) {
    return unavailableResponse(
      DAYMARK_INTENTS.wind,
      t('intent.title.wind'),
      t('intent.wind.unavailable'),
      t('intent.wind.displayUnavailable'),
    );
  }

  const roundedSpeed = Math.round(speed);
  const roundedGusts = gusts == null ? null : Math.round(gusts);
  // Gusts are only worth speaking when they are meaningfully above the mean
  // wind; otherwise the two numbers are noise.
  const hasGusts = roundedGusts != null && roundedGusts >= roundedSpeed + 10;
  let spoken: string;
  let display: string;
  if (roundedSpeed < 5) {
    spoken = t('intent.wind.calm');
    display = t('intent.wind.displayCalm');
  } else if (hasGusts && roundedGusts != null) {
    spoken = t('intent.wind.gusts', { speed: roundedSpeed, gusts: roundedGusts });
    display = t('intent.wind.displayGusts', { speed: roundedSpeed, gusts: roundedGusts });
  } else {
    spoken = t('intent.wind.base', { speed: roundedSpeed });
    display = t('intent.wind.display', { speed: roundedSpeed });
  }

  return {
    intent: DAYMARK_INTENTS.wind,
    title: t('intent.title.wind'),
    spokenText: spoken,
    displayText: display,
    priority: roundedSpeed >= 40 || (roundedGusts ?? 0) >= 60 ? 'high' : 'normal',
    data: {
      available: true,
      speedKph: roundedSpeed,
      gustsKph: roundedGusts,
      directionDegrees: direction == null || Number.isNaN(direction) ? null : Math.round(direction),
    },
  };
}

export function getUVSummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t, locale } = translator(context);
  const currentUv = weather.current?.uv_index;
  const level = uvLevel(currentUv, locale);
  const { currentTime } = locationDayContext(weather, context);
  const protection = getSunProtectionWindow(weather.hourly?.time, weather.hourly?.uv_index, currentTime);
  const uvClause = currentUv == null || Number.isNaN(currentUv)
    ? ''
    : t('intent.uv.indexClause', { value: uvValue(currentUv, locale), level: level.label.toLowerCase() });

  if (protection.status === 'unavailable') {
    return {
      intent: DAYMARK_INTENTS.uv,
      title: t('intent.title.uv'),
      spokenText: uvClause ? `${uvClause}${t('intent.uv.timingUnavailable')}` : t('intent.uv.unavailable'),
      displayText: t('intent.uv.displayUnavailable'),
      priority: 'low',
      data: { available: false, currentUv: currentUv ?? null, level: level.label, status: 'unavailable', window: null },
    };
  }

  if (protection.status === 'window') {
    const { start, end, peak } = protection.window;
    const startLabel = formatLocationTime(start, locale);
    const endLabel = formatLocationTime(end, locale);
    const active = currentTime != null
      && compareLocationTimes(currentTime, start) >= 0
      && compareLocationTimes(currentTime, end) < 0;
    const past = currentTime != null && compareLocationTimes(currentTime, end) >= 0;
    const spoken = active
      ? `${uvClause}${t('intent.uv.until', { end: endLabel })}`
      : past
        ? `${uvClause}${t('intent.uv.passed', { start: startLabel, end: endLabel })}`
        : `${uvClause}${t('intent.uv.between', { start: startLabel, end: endLabel })}`;
    const display = active
      ? t('intent.uv.displayUntil', { end: endLabel })
      : past
        ? t('intent.uv.displayPassed', { start: startLabel, end: endLabel })
        : t('intent.uv.displayBetween', { start: startLabel, end: endLabel });
    return {
      intent: DAYMARK_INTENTS.uv,
      title: t('intent.title.uv'),
      spokenText: spoken,
      displayText: display,
      priority: peak >= 8 ? 'high' : 'normal',
      data: {
        available: true,
        currentUv: currentUv ?? null,
        level: level.label,
        status: active ? 'active' : past ? 'past' : 'future',
        window: { start, end, peak },
      },
    };
  }

  return {
    intent: DAYMARK_INTENTS.uv,
    title: t('intent.title.uv'),
    spokenText: `${uvClause}${t('intent.uv.none')}`,
    displayText: t('intent.uv.displayNone'),
    priority: 'low',
    data: { available: true, currentUv: currentUv ?? null, level: level.label, status: 'none', window: null },
  };
}

export function getAirQualitySummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t, locale } = translator(context);
  const aqi = weather.airQuality?.current?.us_aqi;
  if (aqi == null || Number.isNaN(aqi)) {
    return unavailableResponse(
      DAYMARK_INTENTS.airQuality,
      t('intent.title.air'),
      t('intent.air.unavailable'),
      t('intent.air.displayUnavailable'),
    );
  }
  const level = airLevel(aqi, locale);
  const rounded = Math.round(aqi);
  return {
    intent: DAYMARK_INTENTS.airQuality,
    title: t('intent.title.air'),
    spokenText: `${t('intent.air.summary', { level: level.label.toLowerCase(), value: rounded })}${level.guidance}`,
    displayText: t('intent.air.display', { value: rounded, level: level.label }),
    priority: aqi > 150 ? 'high' : 'normal',
    data: {
      available: true,
      aqi: rounded,
      level: level.label,
      guidance: level.guidance,
      pollutants: {
        pm2_5: weather.airQuality?.current?.pm2_5 ?? null,
        pm10: weather.airQuality?.current?.pm10 ?? null,
        nitrogen_dioxide: weather.airQuality?.current?.nitrogen_dioxide ?? null,
        ozone: weather.airQuality?.current?.ozone ?? null,
      },
    },
  };
}

export function getAlertsSummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t, locale } = translator(context);
  const alerts = getWeatherAlerts(weather, { unit: context.unit, locale });
  if (!alerts.length) {
    return {
      intent: DAYMARK_INTENTS.alerts,
      title: t('intent.title.alerts'),
      spokenText: t('intent.alerts.none'),
      displayText: t('intent.alerts.displayNone'),
      priority: 'low',
      data: { available: true, count: 0, alerts: [] },
    };
  }

  const primary = alerts[0];
  const extra = alerts.length > 1 ? t('intent.alerts.more', { count: alerts.length - 1 }) : '';
  const severityLabel = t(primary.severity === 'severe' ? 'alerts.severity.severe' : primary.severity === 'high' ? 'alerts.severity.high' : 'alerts.severity.moderate');
  return {
    intent: DAYMARK_INTENTS.alerts,
    title: t('intent.title.alerts'),
    spokenText: `${primary.title}. ${primary.spokenSummary ?? primary.summary}${extra}`,
    displayText: `${severityLabel}: ${primary.title}`,
    priority: primary.severity === 'moderate' ? 'normal' : 'high',
    data: {
      available: true,
      count: alerts.length,
      alerts: alerts.map((alert) => ({
        id: alert.id,
        hazard: alert.hazard,
        severity: alert.severity,
        title: alert.title,
        summary: alert.summary,
        startTime: alert.startTime ?? null,
        endTime: alert.endTime ?? null,
      })),
    },
  };
}

export function getHourlySummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t, locale } = translator(context);
  const unit = context.unit ?? DEFAULT_UNIT;
  const hourly = weather.hourly ?? {};
  const times = hourly.time ?? [];
  const { currentTime } = locationDayContext(weather, context);
  const startIndex = currentTime
    ? Math.max(0, times.findIndex((time) => compareLocationTimes(time, currentTime) >= 0))
    : 0;
  const indexes = Array.from(
    { length: Math.min(6, Math.max(0, times.length - startIndex)) },
    (_, offset) => startIndex + offset,
  );
  if (!indexes.length) {
    return unavailableResponse(
      DAYMARK_INTENTS.hours,
      t('intent.title.hours'),
      t('intent.hours.unavailable'),
      t('intent.hours.displayUnavailable'),
    );
  }

  const entries = indexes.map((index) => ({
    time: times[index] ?? null,
    temperature: convertTemperature(hourly.temperature_2m?.[index], unit),
    precipitationProbability: hourly.precipitation_probability?.[index] ?? null,
    weatherCode: hourly.weather_code?.[index] ?? null,
    uvIndex: hourly.uv_index?.[index] ?? null,
  }));

  const knownTemperatures = entries
    .map((entry) => entry.temperature)
    .filter((value): value is number => value != null);
  const firstTemperature = hourly.temperature_2m?.[indexes[0]];
  const lastTemperature = hourly.temperature_2m?.[indexes[indexes.length - 1]];
  const deltaC = firstTemperature != null && lastTemperature != null ? lastTemperature - firstTemperature : null;
  const minTemperature = knownTemperatures.length ? Math.min(...knownTemperatures) : null;
  const maxTemperature = knownTemperatures.length ? Math.max(...knownTemperatures) : null;

  const firstSpoken = spokenTemperature(indexes.length ? hourly.temperature_2m?.[indexes[0]] : null, unit, locale);
  const lastSpoken = spokenTemperature(indexes.length ? hourly.temperature_2m?.[indexes[indexes.length - 1]] : null, unit, locale);
  let trendClause: string | null = null;
  if (firstSpoken && lastSpoken && firstSpoken !== lastSpoken) {
    if (deltaC != null && deltaC >= 2) trendClause = t('intent.hours.trendWarming', { first: firstSpoken, last: lastSpoken });
    else if (deltaC != null && deltaC <= -2) trendClause = t('intent.hours.trendCooling', { first: firstSpoken, last: lastSpoken });
    else trendClause = t('intent.hours.trendSteady', { first: firstSpoken });
  } else if (firstSpoken) {
    trendClause = t('intent.hours.trendAround', { first: firstSpoken });
  }

  let peakProbability = -1;
  let peakProbabilityTime: string | null = null;
  let peakUv = -1;
  let peakUvTime: string | null = null;
  let wetArrivalTime: string | null = null;
  let wetArrivalCode: number | null = null;
  entries.forEach((entry, offset) => {
    if (entry.precipitationProbability != null && entry.precipitationProbability > peakProbability) {
      peakProbability = entry.precipitationProbability;
      peakProbabilityTime = entry.time;
    }
    if (entry.uvIndex != null && entry.uvIndex > peakUv) {
      peakUv = entry.uvIndex;
      peakUvTime = entry.time;
    }
    if (offset > 0 && wetArrivalTime == null && isWetCode(entry.weatherCode)) {
      wetArrivalTime = entry.time;
      wetArrivalCode = entry.weatherCode;
    }
  });

  const spokenParts: string[] = [];
  if (trendClause) spokenParts.push(t('intent.hours.range', { count: indexes.length, trend: trendClause }));
  if (peakProbability >= 40 && peakProbabilityTime) {
    spokenParts.push(t('intent.hours.rainLikely', { time: formatLocationTime(peakProbabilityTime, locale) }));
  } else if (peakProbability >= 20 && peakProbabilityTime) {
    spokenParts.push(t('intent.hours.rainPeak', { percent: Math.round(peakProbability), time: formatLocationTime(peakProbabilityTime, locale) }));
  } else if (wetArrivalTime && wetArrivalCode != null) {
    spokenParts.push(t('intent.hours.wetArrival', { condition: weatherCopy(wetArrivalCode, locale), time: formatLocationTime(wetArrivalTime, locale) }));
  }
  if (peakUv >= 3 && peakUvTime) {
    spokenParts.push(t('intent.hours.uv', { value: uvValue(peakUv, locale), time: formatLocationTime(peakUvTime, locale) }));
  }

  const displayParts: string[] = [];
  if (knownTemperatures.length) {
    displayParts.push(`${displayTempWithUnit(firstTemperature, unit)}→${displayTempWithUnit(lastTemperature, unit)}`);
  }
  if (peakProbability >= 20 && peakProbabilityTime) {
    displayParts.push(`${Math.round(peakProbability)}% · ${formatLocationTime(peakProbabilityTime, locale)}`);
  } else if (wetArrivalTime && wetArrivalCode != null) {
    displayParts.push(`${weatherCopy(wetArrivalCode, locale).toLowerCase()} · ${formatLocationTime(wetArrivalTime, locale)}`);
  }
  if (peakUv >= 3 && peakUvTime) {
    displayParts.push(`UV ${uvValue(peakUv, locale)} · ${formatLocationTime(peakUvTime, locale)}`);
  }

  return {
    intent: DAYMARK_INTENTS.hours,
    title: t('intent.title.hours'),
    spokenText: spokenParts.length ? spokenParts.join(' ') : t('intent.hours.steady'),
    displayText: displayParts.length ? displayParts.join(' · ') : t('intent.hours.displayLittleChange'),
    priority: peakProbability >= 70 ? 'high' : 'normal',
    data: {
      available: true,
      hours: entries,
      trend: deltaC == null ? 'steady' : deltaC >= 2 ? 'warming' : deltaC <= -2 ? 'cooling' : 'steady',
      minTemperature,
      maxTemperature,
      peakRainProbability: peakProbability >= 0 ? Math.round(peakProbability) : null,
      peakRainTime: peakProbabilityTime,
      peakUv: peakUv >= 0 ? peakUv : null,
      peakUvTime,
    },
  };
}

export function getTomorrowSummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t, locale } = translator(context);
  const unit = context.unit ?? DEFAULT_UNIT;
  const daily = weather.daily ?? {};
  /*
   * "Tomorrow" is the next calendar date at the weather location, not the
   * second row of the forecast array. The array may start on a different date
   * (for example a payload fetched before local midnight), so resolve the date
   * first and then find the row that represents it.
   */
  const { today } = locationDayContext(weather, context);
  const tomorrow = today ? addCalendarDays(today, 1) : null;
  const tomorrowIndex = dailyIndexForDate(weather, tomorrow);
  const date = tomorrowIndex >= 0 ? daily.time?.[tomorrowIndex] : null;
  if (!date || !tomorrow) {
    return unavailableResponse(
      DAYMARK_INTENTS.tomorrow,
      t('intent.title.tomorrow'),
      t('intent.tomorrow.unavailable'),
      t('intent.tomorrow.displayUnavailable'),
    );
  }

  const code = daily.weather_code?.[tomorrowIndex];
  const condition = code == null ? null : weatherCopy(code, locale);
  const high = daily.temperature_2m_max?.[tomorrowIndex];
  const low = daily.temperature_2m_min?.[tomorrowIndex];
  const rain = daily.precipitation_probability_max?.[tomorrowIndex];
  const highSpoken = spokenTemperature(high, unit, locale);
  const lowSpoken = spokenTemperature(low, unit, locale);
  const adjectiveKey = conditionAdjectiveKey(code);

  let spoken = t('intent.tomorrow.base', { condition: adjectiveKey ? t(adjectiveKey) : t('condition.changeable') });
  if (highSpoken && lowSpoken) spoken += t('intent.tomorrow.withHighLow', { high: highSpoken, low: lowSpoken });
  else if (highSpoken) spoken += t('intent.tomorrow.withHigh', { high: highSpoken });
  else if (lowSpoken) spoken += t('intent.tomorrow.withLow', { low: lowSpoken });
  spoken += '.';
  if (rain != null && !Number.isNaN(rain)) {
    const roundedRain = Math.round(rain);
    if (roundedRain >= 40) spoken += t('intent.tomorrow.rainLikely', { percent: roundedRain });
    else if (roundedRain >= 20) spoken += t('intent.tomorrow.rainChance', { percent: roundedRain });
  }

  const displayParts = [condition ?? '—'];
  if (high != null && low != null) displayParts.push(`${displayTempWithUnit(high, unit)} / ${displayTempWithUnit(low, unit)}`);
  if (rain != null && !Number.isNaN(rain)) displayParts.push(`${Math.round(rain)}%`);

  return {
    intent: DAYMARK_INTENTS.tomorrow,
    title: t('intent.title.tomorrow'),
    spokenText: spoken,
    displayText: displayParts.join(' · '),
    priority: rain != null && rain >= 70 ? 'high' : 'normal',
    data: {
      available: true,
      date,
      condition: condition ?? null,
      weatherCode: code ?? null,
      high: high ?? null,
      low: low ?? null,
      unit,
      precipitationProbabilityMax: rain ?? null,
    },
  };
}

/* Today's briefing assembles the intent layer; risk comes right after current conditions. */
function deviceDateForWeekday(weekday: WeekdayIndex, now: number): string | null {
  const local = new Date(now);
  if (Number.isNaN(local.getTime())) return null;
  const today = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
  const daysAhead = (weekday - local.getDay() + 7) % 7;
  return addCalendarDays(today, daysAhead);
}

export function getWeekdaySummary(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  const { t, locale } = translator(context);
  const target = normalizeWeekdayIndex(context.weekday);
  const fallbackDay = t('intent.weekday.unknownDay');
  if (target == null) {
    return unavailableResponse(
      DAYMARK_INTENTS.weekday,
      t('intent.title.weekday', { day: fallbackDay }),
      t('intent.weekday.unavailable', { day: fallbackDay }),
      t('intent.weekday.displayUnavailable'),
    );
  }

  const targetDate = deviceDateForWeekday(target, resolveIntentNow(context));
  const dayName = targetDate
    ? formatLocationDate(targetDate, { weekday: 'long' }, locale) ?? targetDate
    : fallbackDay;
  if (!targetDate) {
    return unavailableResponse(
      DAYMARK_INTENTS.weekday,
      t('intent.title.weekday', { day: dayName }),
      t('intent.weekday.unavailable', { day: dayName }),
      t('intent.weekday.displayUnavailable'),
    );
  }

  const daily = weather.daily ?? {};
  const index = dailyIndexForDate(weather, targetDate);
  if (index < 0) {
    return {
      intent: DAYMARK_INTENTS.weekday,
      title: t('intent.title.weekday', { day: dayName }),
      spokenText: t('intent.weekday.outOfRange', { day: dayName }),
      displayText: t('intent.weekday.displayUnavailable'),
      priority: 'low',
      data: { available: false, date: targetDate, weekday: target, day: dayName },
    };
  }

  const unit = context.unit ?? DEFAULT_UNIT;
  const code = daily.weather_code?.[index];
  const condition = code == null ? null : weatherCopy(code, locale);
  const high = daily.temperature_2m_max?.[index];
  const low = daily.temperature_2m_min?.[index];
  const rain = daily.precipitation_probability_max?.[index];
  const highSpoken = spokenTemperature(high, unit, locale);
  const lowSpoken = spokenTemperature(low, unit, locale);
  const adjectiveKey = conditionAdjectiveKey(code);
  const conditionPhrase = adjectiveKey ? t(adjectiveKey) : t('condition.changeable');

  let spoken = t('intent.weekday.base', { day: dayName, condition: conditionPhrase });
  if (highSpoken && lowSpoken) spoken += t('intent.weekday.withHighLow', { high: highSpoken, low: lowSpoken });
  else if (highSpoken) spoken += t('intent.weekday.withHigh', { high: highSpoken });
  else if (lowSpoken) spoken += t('intent.weekday.withLow', { low: lowSpoken });
  spoken += '.';
  if (rain != null && !Number.isNaN(rain)) {
    const roundedRain = Math.round(rain);
    if (roundedRain >= 40) spoken += t('intent.weekday.rainLikely', { percent: roundedRain });
    else if (roundedRain >= 20) spoken += t('intent.weekday.rainChance', { percent: roundedRain });
  }

  const displayParts = [condition ?? '—'];
  if (high != null && low != null) displayParts.push(`${displayTempWithUnit(high, unit)} / ${displayTempWithUnit(low, unit)}`);
  if (rain != null && !Number.isNaN(rain)) displayParts.push(`${Math.round(rain)}%`);

  return {
    intent: DAYMARK_INTENTS.weekday,
    title: t('intent.title.weekday', { day: dayName }),
    spokenText: spoken,
    displayText: displayParts.join(' · '),
    priority: rain != null && rain >= 70 ? 'high' : 'normal',
    data: {
      available: true,
      date: targetDate,
      weekday: target,
      day: dayName,
      condition: condition ?? null,
      weatherCode: code ?? null,
      high: high ?? null,
      low: low ?? null,
      unit,
      precipitationProbabilityMax: rain ?? null,
    },
  };
}

export function getTodayBriefing(weather: WeatherPayload, context: IntentContext = {}): DaymarkIntentResponse {
  context = withResolvedNow(context);
  const { t, locale } = translator(context);
  const current = getCurrentConditions(weather, context);
  const alerts = getAlertsSummary(weather, context);
  const rain = getRainSummary(weather, context);
  const uv = getUVSummary(weather, context);
  const air = getAirQualitySummary(weather, context);

  /*
   * Concise spoken rundown (~15-20 s): current conditions, alerts, rain only
   * when it matters, the day's temperature range, meaningful UV and air
   * quality that is not simply "good". The full detail stays in displayText
   * and the cards below the hero.
   */
  const alertCount = typeof alerts.data?.count === 'number' ? alerts.data.count : 0;
  const unit = context.unit ?? DEFAULT_UNIT;
  /*
   * The daily array is addressed by the location's current calendar date, not
   * by index 0: a stale payload can still list yesterday first. If today is
   * absent from the payload, omit the range rather than reading another day.
   */
  const { today } = locationDayContext(weather, context);
  const todayIndex = dailyIndexForDate(weather, today);
  const maxSpoken = spokenTemperature(todayIndex >= 0 ? weather.daily?.temperature_2m_max?.[todayIndex] : null, unit, locale);
  const minSpoken = spokenTemperature(todayIndex >= 0 ? weather.daily?.temperature_2m_min?.[todayIndex] : null, unit, locale);
  const currentUv = weather.current?.uv_index;
  const uvLevelLabel = typeof uv.data?.level === 'string' ? uv.data.level : null;
  const aqi = typeof air.data?.aqi === 'number' ? air.data.aqi : null;
  const airLevelLabel = typeof air.data?.level === 'string' ? air.data.level : null;

  const spokenParts = [current.spokenText];
  if (alertCount > 0) spokenParts.push(alerts.spokenText);
  if (rain.data?.expected === true) spokenParts.push(rain.spokenText);
  if (maxSpoken && minSpoken) {
    spokenParts.push(t('intent.today.range', { max: maxSpoken, min: minSpoken }));
  }
  if (currentUv != null && !Number.isNaN(currentUv) && currentUv >= 3 && uvLevelLabel) {
    spokenParts.push(t('intent.today.uv', { level: uvLevelLabel.toLowerCase() }));
  }
  if (aqi != null && aqi > 50 && airLevelLabel) {
    spokenParts.push(t('intent.today.air', { level: airLevelLabel.toLowerCase() }));
  }

  const priorities = [current.priority, alerts.priority, rain.priority, uv.priority, air.priority];
  const priority: IntentPriority = priorities.includes('high') ? 'high' : 'normal';
  const displayParts = [current.displayText];
  if (alertCount > 0) displayParts.push(alerts.displayText);
  displayParts.push(rain.displayText, uv.displayText, air.displayText);

  return {
    intent: DAYMARK_INTENTS.today,
    title: t('intent.title.today'),
    spokenText: spokenParts.join(' '),
    displayText: displayParts.join(' · '),
    priority,
    data: {
      current: current.data ?? null,
      alerts: alerts.data ?? null,
      rain: rain.data ?? null,
      uv: uv.data ?? null,
      airQuality: air.data ?? null,
    },
  };
}

export function getIntentResponse(
  intent: DaymarkIntentId,
  weather: WeatherPayload,
  context: IntentContext = {},
): DaymarkIntentResponse {
  context = withResolvedNow(context);
  switch (intent) {
    case DAYMARK_INTENTS.today:
      return getTodayBriefing(weather, context);
    case DAYMARK_INTENTS.current:
      return getCurrentConditions(weather, context);
    case DAYMARK_INTENTS.rain:
      return getRainSummary(weather, context);
    case DAYMARK_INTENTS.snow:
      return getSnowSummary(weather, context);
    case DAYMARK_INTENTS.wind:
      return getWindSummary(weather, context);
    case DAYMARK_INTENTS.uv:
      return getUVSummary(weather, context);
    case DAYMARK_INTENTS.airQuality:
      return getAirQualitySummary(weather, context);
    case DAYMARK_INTENTS.alerts:
      return getAlertsSummary(weather, context);
    case DAYMARK_INTENTS.hours:
      return getHourlySummary(weather, context);
    case DAYMARK_INTENTS.tomorrow:
      return getTomorrowSummary(weather, context);
    case DAYMARK_INTENTS.weekday:
      return getWeekdaySummary(weather, context);
  }
}

/*
 * Deterministic command resolver for exact tokens and future deep links
 * (`?intent=today`). Language-independent.
 */
export const INTENT_COMMANDS: Record<string, DaymarkIntentId> = {
  today: DAYMARK_INTENTS.today,
  briefing: DAYMARK_INTENTS.today,
  current: DAYMARK_INTENTS.current,
  now: DAYMARK_INTENTS.current,
  rain: DAYMARK_INTENTS.rain,
  snow: DAYMARK_INTENTS.snow,
  windy: DAYMARK_INTENTS.wind,
  wind: DAYMARK_INTENTS.wind,
  gusts: DAYMARK_INTENTS.wind,
  uv: DAYMARK_INTENTS.uv,
  'air-quality': DAYMARK_INTENTS.airQuality,
  air: DAYMARK_INTENTS.airQuality,
  aqi: DAYMARK_INTENTS.airQuality,
  alerts: DAYMARK_INTENTS.alerts,
  warning: DAYMARK_INTENTS.alerts,
  warnings: DAYMARK_INTENTS.alerts,
  hours: DAYMARK_INTENTS.hours,
  hourly: DAYMARK_INTENTS.hours,
  tomorrow: DAYMARK_INTENTS.tomorrow,
};

export const INTENT_QUERY_VALUES: Record<DaymarkIntentId, string> = {
  [DAYMARK_INTENTS.today]: 'today',
  [DAYMARK_INTENTS.current]: 'current',
  [DAYMARK_INTENTS.rain]: 'rain',
  [DAYMARK_INTENTS.snow]: 'snow',
  [DAYMARK_INTENTS.wind]: 'wind',
  [DAYMARK_INTENTS.uv]: 'uv',
  [DAYMARK_INTENTS.airQuality]: 'air-quality',
  [DAYMARK_INTENTS.alerts]: 'alerts',
  [DAYMARK_INTENTS.hours]: 'hours',
  [DAYMARK_INTENTS.tomorrow]: 'tomorrow',
  [DAYMARK_INTENTS.weekday]: 'weekday',
};

export function resolveIntentCommand(command: string | null | undefined): DaymarkIntentId | null {
  if (!command) return null;
  const normalized = command.trim().toLowerCase().replace(/[_\s]+/g, '-');
  return INTENT_COMMANDS[normalized] ?? null;
}

export function getIntentQueryValue(intent: DaymarkIntentId): string {
  return INTENT_QUERY_VALUES[intent];
}

export const UNKNOWN_INTENT_MESSAGE =
  "I can help with today's weather, rain, snow, wind, UV, air quality, the next few hours, tomorrow, or a named weekday.";

/**
 * Answers several intents in one response, preserving the order the caller
 * asked for. Single-intent questions keep the exact behaviour of
 * {@link getIntentResponse}.
 */
export function getCombinedIntentResponse(
  intents: readonly DaymarkIntentId[],
  weather: WeatherPayload,
  context: IntentContext = {},
): DaymarkIntentResponse {
  context = withResolvedNow(context);
  const unique: DaymarkIntentId[] = [];
  for (const intent of intents) {
    if (!unique.includes(intent)) unique.push(intent);
  }
  if (!unique.length) {
    throw new Error('getCombinedIntentResponse requires at least one intent');
  }
  const responses = unique.map((intent) => getIntentResponse(intent, weather, context));
  if (responses.length === 1) return responses[0];

  const priority: IntentPriority = responses.some((response) => response.priority === 'high')
    ? 'high'
    : responses.some((response) => response.priority === 'normal')
      ? 'normal'
      : 'low';

  /*
   * When the speaker explicitly asked for today's overview as well as specific
   * subjects ("today's briefing, including rain and wind"), the briefing leads
   * and a subject answer is only added when the briefing does not already say
   * it word for word (the briefing embeds the current-conditions, rain and
   * alert sentences). This keeps the umbrella rule's intent: no repeated facts.
   */
  const briefing = responses.find((response) => response.intent === DAYMARK_INTENTS.today);
  const ordered = briefing ? [briefing, ...responses.filter((response) => response !== briefing)] : responses;
  const spokenParts: string[] = [];
  const displayParts: string[] = [];
  for (const response of ordered) {
    const spoken = response.spokenText.trim();
    const display = response.displayText.trim();
    const alreadySaid = response !== briefing && briefing !== undefined && spoken !== '' && briefing.spokenText.includes(spoken);
    if (!alreadySaid && spoken) spokenParts.push(spoken);
    const alreadyShown = response !== briefing && briefing !== undefined && display !== '' && briefing.displayText.includes(display);
    if (!alreadyShown && display) displayParts.push(display);
  }

  return {
    intent: unique[0],
    intents: unique,
    title: responses.map((response) => response.title).join(' · '),
    spokenText: spokenParts.join(' '),
    displayText: displayParts.join(' · '),
    priority,
    data: {
      available: responses.every((response) => response.data?.available !== false),
      intents: unique,
      responses: responses.map((response) => ({
        intent: response.intent,
        data: response.data ?? null,
      })),
    },
  };
}

/*
 * Deterministic transcript understanding for "Ask Daymark".
 *
 * Diacritics are folded to ASCII first ("qualité" → "qualite", "mañana" →
 * "manana") so the same keyword rules work across English, French and Spanish.
 * Rule-based only: no LLM, no network, no storage.
 */
export function normalizeTranscript(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/*
 * Current-conditions triggers, in three groups:
 *
 * - STRONG_CURRENT names the present explicitly ("now", "ahora", "maintenant")
 *   or asks how warm it feels now ("how hot", "is it cold", "il fait froid",
 *   "hace calor"). It always selects current conditions.
 * - GENERIC_CURRENT is the generic "what's the weather like" question ("what's
 *   it like", "quel temps", "qué tiempo"). With no other time scope it asks
 *   about now; with "today", "tomorrow" or a later window it is only the frame
 *   of that question ("quel temps fait-il aujourd'hui" = "what's the weather
 *   today", "qué tiempo hará mañana" = "what's the weather tomorrow").
 * - DESCRIPTIVE_CURRENT names a measurement or condition ("temperature",
 *   "temperatura", fog, sunny, cloudy, "is it snowing"). With no other time
 *   scope it is answered from current conditions; with "tomorrow" or a later
 *   window the tomorrow briefing / hourly outlook already carries the
 *   temperatures and conditions, so current conditions would answer for the
 *   wrong time.
 */
const STRONG_CURRENT = /\bnow\b|\bright now\b|\bcurrently\b|\bhow (?:hot|cold|warm)\b|\bis it (?:very |too |really )?(?:hot|cold|warm|chilly|freezing)\b|\bcurrent conditions?\b|\bmaintenant\b|\bil fait (?:tres |trop )?(?:chaud|froid|frais|doux)\b|\bfait il (?:chaud|froid|frais|doux)\b|\bahora\b|\bhace (?:mucho )?(?:calor|frio|fresco)\b/;
const GENERIC_CURRENT = /\bwhat'?s it like\b|\bwhat is it like\b|\bquel temps\b|\bque tiempo\b/;
const DESCRIPTIVE_CURRENT = /\btemperature\b|\btemperatura\b|\bfog(?:gy)?\b|\bmist(?:y)?\b|\bis it (?:sunny|cloudy|overcast|snowing)\b|\bbrouillard\b|\bbrume\b|\bil (?:fait|fait il) beau\b|\bfait il beau\b|\bil neige\b|\bnuageux\b|\bniebla\b|\bneblina\b|\bhace (?:sol|buen tiempo)\b|\besta (?:soleado|nublado|nevando)\b|\bnieva\b/;

const TRANSCRIPT_RULES: ReadonlyArray<{ intent: DaymarkIntentId; matches: RegExp }> = [
  // Spanish "mañana" is both "tomorrow" and "morning". After "la"/"esta"/"cada"
  // ("por la mañana", "esta mañana") it means morning, so it must not select
  // tomorrow. "mañana por la mañana" (tomorrow morning) still matches on the
  // first word.
  { intent: DAYMARK_INTENTS.tomorrow, matches: /\btomorrow\b|\bdemain\b|(?<!\b(?:la|esta|cada) )\bmanana\b/ },
  { intent: DAYMARK_INTENTS.weekday, matches: /\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi|domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b/ },
  { intent: DAYMARK_INTENTS.snow, matches: /\bsnow(?:ing|y|s)?\b|\bneige\b|\bneiger\b|\bnevar\b|\bnieve\b/ },
  { intent: DAYMARK_INTENTS.alerts, matches: /\balerts?\b|\bwarnings?\b|\bsevere weather\b|\bdangerous\b|\bdanger\b|\balerte?s?\b|\bdangereux?\b|\balertas?\b|\bpeligro\b|\bpeligroso\b/ },
  { intent: DAYMARK_INTENTS.rain, matches: /\brain(?:ing|y|s)?\b|\bumbrella\b|\bshowers?\b|\bdrizzle\b|\bstorm(?:y|s)?\b|\bpluie\b|\bpleuvoir\b|\bpleut\b|\bpleuvra\b|\bparapluie\b|\baverses?\b|\borages?\b|\blluvia\b|\bllover\b|\bllueve\b|\bllovera\b|\blloviendo\b|\bparaguas\b|\bchubascos?\b|\btormentas?\b/ },
  { intent: DAYMARK_INTENTS.wind, matches: /\bwind(?:y|s)?\b|\bgusts?\b|\bgusty\b|\bvent\b|\bventeux\b|\brafales?\b|\bviento\b|\brachas?\b|\brafagas?\b/ },
  { intent: DAYMARK_INTENTS.uv, matches: /\buv\b|\bsun protection\b|\bsunscreen\b|\bsun cream\b|\bsunblock\b|\bsunburn\b|\bburn\b|\bprotection solaire\b|\bcreme solaire\b|\bprotector solar\b|\bcrema solar\b|\bquemadura\b/ },
  { intent: DAYMARK_INTENTS.airQuality, matches: /\bair quality\b|\baqi\b|\bpollution\b|\bpollutants?\b|\bsmog\b|\bair\b|\bqualite de l'?air\b|\bcalidad del aire\b|\bcontaminacion\b/ },
  { intent: DAYMARK_INTENTS.hours, matches: /\bnext few hours\b|\bnext hours\b|\blater\b|\bthis afternoon\b|\bthis evening\b|\btonight\b|\bnext few\b|\bprochaines heures\b|\bce soir\b|\bcet apres midi\b|\bproximas horas\b|\besta tarde\b|\besta noche\b/ },
  // Current conditions. The rule is the union of three groups (see below):
  // explicit "now"/temperature-feel questions, generic "what's it like"
  // questions and descriptive temperature/condition words. Present-tense
  // "il fait chaud" / "fait-il froid" / "hace calor" / "is it cold" ask how
  // warm it is now; future "hará calor mañana" is a tomorrow question (like
  // "will tomorrow be warm?") and is not matched here.
  { intent: DAYMARK_INTENTS.current, matches: new RegExp(`${STRONG_CURRENT.source}|${GENERIC_CURRENT.source}|${DESCRIPTIVE_CURRENT.source}`) },
  { intent: DAYMARK_INTENTS.today, matches: /\btoday\b|\bweather\b|\bforecast\b|\bbriefing\b|\baujourd'?hui\b|\bmeteo\b|\bhoy\b|\btiempo\b|\bpronostico\b/ },
];

/*
 * The umbrella `today` intent is normally dropped from a compound question
 * because its briefing repeats the specific subjects. It is kept when the
 * speaker explicitly names today AND asks for the overview itself ("give me
 * today's briefing, including rain and wind", "la météo d'aujourd'hui avec la
 * pluie", "el pronóstico de hoy con lluvia y viento"). A plain day reference
 * ("will it rain today") is not an overview request and still drops it.
 */
const EXPLICIT_TODAY = /\btoday'?s?\b|\baujourd'?hui\b|\bhoy\b/;
const OVERVIEW_REQUEST = /\bweather\b|\bforecast\b|\bbriefing\b|\boutlook\b|\bmeteo\b|\bprevisions?\b|\bbulletin\b|\bpronostico\b|\bprevision\b|\bresumen\b|\btiempo (?:de|para) hoy\b/;

function asksForTodayOverview(normalized: string): boolean {
  return EXPLICIT_TODAY.test(normalized) && OVERVIEW_REQUEST.test(normalized);
}

/*
 * Drops current conditions when they were selected only by a generic or
 * descriptive word and the question is scoped to another time (see the
 * STRONG/GENERIC/DESCRIPTIVE_CURRENT groups). "What's the temperature
 * tomorrow?" is a tomorrow question, not "now + tomorrow", in every language.
 */
function dropScopedCurrent(found: DaymarkIntentId[], normalized: string): void {
  const index = found.indexOf(DAYMARK_INTENTS.current);
  if (index === -1 || STRONG_CURRENT.test(normalized)) return;
  const tomorrow = ruleFor(DAYMARK_INTENTS.tomorrow);
  const hours = ruleFor(DAYMARK_INTENTS.hours);
  // Judged per clause: "will it rain this afternoon and what's the
  // temperature?" still asks for the temperature now in its second clause.
  const clauses = normalized.split(/\s(?:and|et|y)\s/);
  const unscoped = clauses.some((clause) => {
    const generic = GENERIC_CURRENT.test(clause);
    const descriptive = DESCRIPTIVE_CURRENT.test(clause);
    if (!generic && !descriptive) return false;
    const laterScope = tomorrow.test(clause) || hours.test(clause);
    const todayFrame = generic && !descriptive && EXPLICIT_TODAY.test(clause);
    return !(laterScope || todayFrame);
  });
  if (!unscoped) found.splice(index, 1);
}

function ruleFor(intent: DaymarkIntentId): RegExp {
  const rule = TRANSCRIPT_RULES.find((candidate) => candidate.intent === intent);
  if (!rule) throw new Error(`missing transcript rule for ${intent}`);
  return rule.matches;
}

/**
 * Every intent named by the transcript, in rule order and without duplicates.
 *
 * A compound question ("will it rain, how warm is it and how windy is it")
 * returns rain + current + wind. The umbrella `today` intent is dropped when
 * the user asked for specific subjects, because its briefing already includes
 * them and would repeat the same facts, unless the speaker explicitly asked
 * for today's overview as well (see asksForTodayOverview).
 */
export function resolveIntentTranscripts(transcript: string | null | undefined): DaymarkIntentId[] {
  if (!transcript) return [];
  const normalized = normalizeTranscript(transcript);
  if (!normalized) return [];
  const found: DaymarkIntentId[] = [];
  for (const rule of TRANSCRIPT_RULES) {
    if (rule.matches.test(normalized) && !found.includes(rule.intent)) found.push(rule.intent);
  }
  dropScopedCurrent(found, normalized);
  if (found.length > 1 && !asksForTodayOverview(normalized)) {
    const umbrella = found.indexOf(DAYMARK_INTENTS.today);
    if (umbrella !== -1) found.splice(umbrella, 1);
  }
  return found;
}

/** The primary intent (first match). Kept for single-intent callers. */
export function resolveIntentTranscript(transcript: string | null | undefined): DaymarkIntentId | null {
  return resolveIntentTranscripts(transcript)[0] ?? null;
}
