import { translate, type Locale } from './i18n';
import { airLevel, weatherCopy, type Unit, type WeatherPayload } from './weather';

/**
 * Display snapshot for the Android home-screen widget.
 *
 * Built only from a forecast the app has already loaded. The result has no
 * coordinates: the widget does not fetch weather and does not need a position.
 */
export type WidgetHourSnapshot = {
  time: string | null;
  temperatureC: number | null;
  precipitationProbability: number | null;
  weatherCode: number | null;
  now: boolean;
};

export type WidgetSnapshot = {
  unit: Unit;
  placeName: string;
  country: string | null;
  countryCode: string | null;
  fetchedAt: number;
  condition: string;
  aqiLabel: string | null;
  temperatureC: number | null;
  feelsLikeC: number | null;
  humidity: number | null;
  windKmh: number | null;
  windDirectionDegrees: number | null;
  rainProbability: number | null;
  rainfallMm: number | null;
  uvIndex: number | null;
  aqi: number | null;
  pressureHpa: number | null;
  visibilityKm: number | null;
  dewPointC: number | null;
  weatherCode: number | null;
  isDay: boolean | null;
  sunrise: string | null;
  sunset: string | null;
  hourly: WidgetHourSnapshot[];
};

const MAX_TEXT = 160;
const MAX_HOURLY = 4;

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length <= MAX_TEXT ? trimmed : trimmed.slice(0, MAX_TEXT);
}

function at(values: ReadonlyArray<number | null> | null | undefined, index: number): number | null {
  if (!values || index < 0 || index >= values.length) return null;
  return finite(values[index]);
}

export function widgetHourKey(value: string | null | undefined): string | null {
  if (!value || value.length < 13 || value.charAt(10) !== 'T') return null;
  return value.slice(0, 13);
}

export function widgetPlaceLabel(city: string | null | undefined, country?: string | null, countryCode?: string | null): string {
  const name = text(city) ?? '';
  if (!name) return '';
  const code = (countryCode ?? '').trim().toUpperCase();
  const region = (country ?? '').trim();
  const uk = code === 'GB' || code === 'UK' || /^(united kingdom|uk|great britain|britain)$/i.test(region);
  if (uk) return /,\s*UK$/i.test(name) ? name : `${name}, UK`;
  if (!region || name.toLowerCase().includes(region.toLowerCase())) return name;
  return `${name}, ${region}`;
}

/** Index of the current hour, or the latest hour at or before currentTime. */
export function widgetHourIndex(times: ReadonlyArray<string | null> | null | undefined, currentTime: string | null | undefined): number {
  if (!times || times.length === 0) return 0;
  let fallback = 0;
  for (let index = 0; index < times.length; index += 1) {
    const value = times[index] ?? '';
    if (currentTime && value === currentTime) return index;
    if (currentTime && value && value <= currentTime) fallback = index;
  }
  return fallback;
}

export function buildWidgetSnapshot(input: {
  weather: WeatherPayload;
  placeName: string;
  country?: string | null;
  countryCode?: string | null;
  unit: Unit;
  locale: Locale;
  fetchedAt: number;
}): WidgetSnapshot {
  const current = input.weather.current ?? {};
  const hourly = input.weather.hourly ?? {};
  const daily = input.weather.daily ?? {};
  const times = hourly.time ?? [];
  const index = widgetHourIndex(times, current.time ?? null);
  const weatherCode = finite(current.weather_code);
  const aqi = finite(input.weather.airQuality?.current?.us_aqi);
  const visibilityMetres = at(hourly.visibility, index);
  const currentHour = widgetHourKey(current.time ?? null);
  const hours: WidgetHourSnapshot[] = [];
  const hourCount = Math.min(MAX_HOURLY, Math.max(0, times.length - index));
  for (let offset = 0; offset < hourCount; offset += 1) {
    const hourIndex = index + offset;
    const hourTime = text(times[hourIndex] ?? null);
    hours.push({
      time: hourTime,
      temperatureC: at(hourly.temperature_2m, hourIndex),
      precipitationProbability: at(hourly.precipitation_probability, hourIndex),
      weatherCode: at(hourly.weather_code, hourIndex),
      now: currentHour != null && widgetHourKey(hourTime) === currentHour,
    });
  }
  const dayFlag = (current as { is_day?: unknown }).is_day;

  return {
    unit: input.unit === 'fahrenheit' ? 'fahrenheit' : 'celsius',
    placeName: text(input.placeName) ?? '',
    country: text(input.country ?? null),
    countryCode: text(input.countryCode ?? null),
    fetchedAt: Number.isFinite(input.fetchedAt) && input.fetchedAt > 0 ? Math.floor(input.fetchedAt) : 0,
    condition: weatherCode == null
      ? text(translate(input.locale, 'condition.changeable')) ?? ''
      : text(weatherCopy(weatherCode, input.locale)) ?? '',
    aqiLabel: aqi == null ? null : text(airLevel(aqi, input.locale).label),
    temperatureC: finite(current.temperature_2m),
    feelsLikeC: finite(current.apparent_temperature),
    humidity: finite(current.relative_humidity_2m),
    windKmh: finite(current.wind_speed_10m),
    windDirectionDegrees: finite(current.wind_direction_10m),
    rainProbability: at(hourly.precipitation_probability, index),
    rainfallMm: finite(current.precipitation),
    uvIndex: finite(current.uv_index),
    aqi,
    pressureHpa: finite(current.pressure_msl),
    visibilityKm: visibilityMetres == null ? null : visibilityMetres / 1000,
    dewPointC: finite(current.dew_point_2m),
    weatherCode,
    isDay: dayFlag === 0 || dayFlag === 1 ? dayFlag === 1 : null,
    sunrise: text(daily.sunrise?.[0] ?? null),
    sunset: text(daily.sunset?.[0] ?? null),
    hourly: hours,
  };
}
