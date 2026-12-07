import { describe, expect, it } from 'vitest';
import {
  DAYMARK_INTENTS,
  INTENT_QUERY_VALUES,
  UNKNOWN_INTENT_MESSAGE,
  getAirQualitySummary,
  getAlertsSummary,
  getCurrentConditions,
  getHourlySummary,
  getIntentQueryValue,
  getCombinedIntentResponse,
  getIntentResponse,
  getRainSummary,
  getWindSummary,
  getTodayBriefing,
  getTomorrowSummary,
  getUVSummary,
  normalizeTranscript,
  resolveIntentCommand,
  resolveIntentTranscript,
  resolveIntentTranscripts,
  type DaymarkIntentId,
  type DaymarkIntentResponse,
} from './weather-intents';
import type { WeatherPayload } from './weather';

const HOURS = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00',
  '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00']
  .map((time) => `2026-09-11T${time}`);

/* 13:00 on 2026-09-11 at the fixture location (Europe/London, BST). */
const FIXTURE_NOW = Date.UTC(2026, 8, 11, 12, 0);

const DEFAULT_CURRENT = {
  time: '2026-09-11T13:00',
  temperature_2m: 18.4,
  relative_humidity_2m: 62,
  apparent_temperature: 17.1,
  precipitation: 0,
  cloud_cover: 80,
  weather_code: 3,
  uv_index: 4,
  wind_speed_10m: 14,
  wind_gusts_10m: 30,
  wind_direction_10m: 240,
};

const DEFAULT_HOURLY = {
  time: HOURS,
  temperature_2m: [14, 15, 16, 17, 18, 18.4, 19, 19, 18, 17, 16, 15, 14, 13, 12, 11],
  precipitation_probability: [5, 5, 10, 10, 10, 10, 20, 30, 45, 60, 40, 20, 10, 5, 5, 5],
  weather_code: [3, 3, 3, 2, 2, 3, 3, 61, 61, 80, 80, 3, 3, 3, 2, 2],
  uv_index: [0, 1, 2, 3, 3, 4, 5, 4, 3, 2, 1, 0, 0, 0, 0, 0],
};

const DEFAULT_DAILY = {
  time: ['2026-09-11', '2026-09-12', '2026-09-13'],
  weather_code: [3, 61, 0],
  temperature_2m_max: [19, 17, 21],
  temperature_2m_min: [11, 10, 12],
  precipitation_probability_max: [60, 90, 0],
  sunrise: ['2026-09-11T06:30'],
  sunset: ['2026-09-11T19:40'],
  uv_index_max: [5, 3, 6],
};

const DEFAULT_AIR = {
  current: { us_aqi: 33, pm10: 12, pm2_5: 6.5, nitrogen_dioxide: 9, ozone: 60 },
  hourly: { time: ['2026-09-11T13:00'], us_aqi: [33], pm10: [12], pm2_5: [6.5] },
};

type WeatherOverrides = {
  current?: WeatherPayload['current'];
  hourly?: WeatherPayload['hourly'];
  daily?: WeatherPayload['daily'];
  airQuality?: WeatherPayload['airQuality'];
};

function buildWeather(overrides: WeatherOverrides = {}): WeatherPayload {
  return {
    latitude: 51.51,
    longitude: -0.13,
    timezone: 'Europe/London',
    timezone_abbreviation: 'BST',
    utc_offset_seconds: 3600,
    current: 'current' in overrides ? overrides.current : DEFAULT_CURRENT,
    hourly: 'hourly' in overrides ? overrides.hourly : DEFAULT_HOURLY,
    daily: 'daily' in overrides ? overrides.daily : DEFAULT_DAILY,
    airQuality: 'airQuality' in overrides ? overrides.airQuality : DEFAULT_AIR,
  };
}

function expectValidResponse(response: DaymarkIntentResponse, intent: DaymarkIntentId): void {
  expect(response.intent).toBe(intent);
  expect(response.title.length).toBeGreaterThan(0);
  expect(response.spokenText.length).toBeGreaterThan(0);
  expect(response.displayText.length).toBeGreaterThan(0);
  expect(['low', 'normal', 'high']).toContain(response.priority);
}

describe('intent vocabulary', () => {
  it('exposes stable intent identifiers', () => {
    expect(DAYMARK_INTENTS).toEqual({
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
    });
  });

  it('resolves canonical commands deterministically', () => {
    expect(resolveIntentCommand('today')).toBe(DAYMARK_INTENTS.today);
    expect(resolveIntentCommand(' RAIN ')).toBe(DAYMARK_INTENTS.rain);
    expect(resolveIntentCommand('snow')).toBe(DAYMARK_INTENTS.snow);
    expect(resolveIntentCommand('uv')).toBe(DAYMARK_INTENTS.uv);
    expect(resolveIntentCommand('air-quality')).toBe(DAYMARK_INTENTS.airQuality);
    expect(resolveIntentCommand('air_quality')).toBe(DAYMARK_INTENTS.airQuality);
    expect(resolveIntentCommand('hours')).toBe(DAYMARK_INTENTS.hours);
    expect(resolveIntentCommand('tomorrow')).toBe(DAYMARK_INTENTS.tomorrow);
    expect(resolveIntentCommand('weather please')).toBeNull();
    expect(resolveIntentCommand('')).toBeNull();
    expect(resolveIntentCommand(null)).toBeNull();
  });

  it('maps intents to future deep-link values', () => {
    expect(getIntentQueryValue(DAYMARK_INTENTS.airQuality)).toBe('air-quality');
    expect(Object.values(INTENT_QUERY_VALUES)).toEqual([
      'today', 'current', 'rain', 'snow', 'wind', 'uv', 'air-quality', 'alerts', 'hours', 'tomorrow', 'weekday',
    ]);
  });

  it('returns a valid response for every intent through getIntentResponse', () => {
    const weather = buildWeather();
    for (const intent of Object.values(DAYMARK_INTENTS)) {
      expectValidResponse(getIntentResponse(intent, weather), intent);
    }
  });
});

describe('getCurrentConditions', () => {
  it('summarises conditions for the provided location', () => {
    const response = getCurrentConditions(buildWeather(), { locationName: 'London' });
    expect(response.intent).toBe(DAYMARK_INTENTS.current);
    expect(response.spokenText).toContain('18 degrees Celsius');
    expect(response.spokenText).toContain('in London');
    expect(response.spokenText).toContain('overcast');
    expect(response.spokenText).toContain('feels like 17 degrees Celsius');
    expect(response.data?.temperature).toBe(18);
    expect(response.data?.available).toBe(true);
  });

  it('works for a selected location other than London', () => {
    const response = getCurrentConditions(buildWeather(), { locationName: 'Tokyo' });
    expect(response.spokenText).toContain('in Tokyo');
    expect(response.spokenText).not.toContain('London');
  });

  it('honours a Fahrenheit context', () => {
    const response = getCurrentConditions(buildWeather(), { unit: 'fahrenheit' });
    expect(response.spokenText).toContain('65 degrees Fahrenheit');
    expect(response.data?.temperature).toBe(65);
    expect(response.data?.unit).toBe('fahrenheit');
  });

  it('handles missing temperature gracefully', () => {
    const response = getCurrentConditions(buildWeather({
      current: { time: '2026-09-11T13:00', temperature_2m: null },
    }));
    expect(response.spokenText).toContain('unavailable');
    expect(response.priority).toBe('low');
    expect(response.data?.available).toBe(false);
  });
});

describe('getRainSummary', () => {
  it('reports when rain is likely later today', () => {
    const response = getRainSummary(buildWeather(), { locale: 'en-US', now: FIXTURE_NOW });
    expect(response.spokenText).toContain('Rain is likely later today');
    expect(response.spokenText).toContain('5 PM');
    expect(response.spokenText).toContain('60%');
    expect(response.data?.expected).toBe(true);
    expect(response.data?.peakTime).toBe('2026-09-11T17:00');
    expect(response.data?.likelyTime).toBe('2026-09-11T16:00');
  });

  it('reports no rain when probabilities stay low', () => {
    const response = getRainSummary(buildWeather({
      hourly: { ...DEFAULT_HOURLY, precipitation_probability: HOURS.map(() => 5) },
    }), { now: FIXTURE_NOW });
    expect(response.spokenText).toBe("Rain isn't expected for the rest of today.");
    expect(response.displayText).toBe('No rain expected');
    expect(response.data?.expected).toBe(false);
    expect(response.priority).toBe('low');
  });

  it('reports rain happening now without overstating later rain', () => {
    const response = getRainSummary(buildWeather({
      current: { ...DEFAULT_CURRENT, precipitation: 0.6 },
      hourly: { ...DEFAULT_HOURLY, precipitation_probability: HOURS.map(() => 10) },
    }), { now: FIXTURE_NOW });
    expect(response.spokenText).toContain("It's raining now.");
    expect(response.data?.rainingNow).toBe(true);
  });

  it('handles missing hourly rain data', () => {
    const response = getRainSummary(buildWeather({ hourly: {} }));
    expect(response.spokenText).toContain('unavailable');
    expect(response.data?.available).toBe(false);
  });
});

describe('getUVSummary', () => {
  it('reports an active protection window with the reused threshold logic', () => {
    const response = getUVSummary(buildWeather(), { locale: 'en-US', now: FIXTURE_NOW });
    expect(response.spokenText).toContain('The UV index is 4 (moderate).');
    expect(response.spokenText).toContain('Sun protection is recommended until 5 PM.');
    expect(response.data?.status).toBe('active');
    expect(response.data?.window).toEqual({ start: '2026-09-11T11:00', end: '2026-09-11T17:00', peak: 5 });
  });

  it('reports a future protection window', () => {
    const response = getUVSummary(buildWeather({
      current: { ...DEFAULT_CURRENT, time: '2026-09-11T08:00', uv_index: 0 },
    }), { locale: 'en-US', now: Date.UTC(2026, 8, 11, 7, 0) });
    expect(response.spokenText).toContain('between 11 AM and 5 PM');
    expect(response.data?.status).toBe('future');
  });

  it('reports a protection window that has passed', () => {
    const response = getUVSummary(buildWeather({
      current: { ...DEFAULT_CURRENT, time: '2026-09-11T18:00', uv_index: 1 },
    }), { locale: 'en-US', now: Date.UTC(2026, 8, 11, 17, 0) });
    expect(response.spokenText).toContain('has passed');
    expect(response.data?.status).toBe('past');
  });

  it('reports no protection window when UV never reaches the threshold', () => {
    const response = getUVSummary(buildWeather({
      current: { ...DEFAULT_CURRENT, uv_index: 1 },
      hourly: { ...DEFAULT_HOURLY, uv_index: HOURS.map(() => 1) },
    }), { now: FIXTURE_NOW });
    expect(response.spokenText).toContain('No sun protection window is expected today.');
    expect(response.data?.status).toBe('none');
  });

  it('handles missing UV data', () => {
    const response = getUVSummary(buildWeather({ hourly: {}, current: { time: '2026-09-11T13:00' } }));
    expect(response.spokenText).toContain('unavailable');
    expect(response.data?.available).toBe(false);
  });
});

describe('getAirQualitySummary', () => {
  it('summarises AQI in plain English without sensor claims', () => {
    const response = getAirQualitySummary(buildWeather());
    expect(response.spokenText).toContain('Air quality is good (US AQI 33).');
    expect(response.spokenText.toLowerCase()).not.toContain('sensor');
    expect(response.data?.level).toBe('Good');
    expect(response.data?.aqi).toBe(33);
  });

  it('handles unavailable AQI gracefully', () => {
    const response = getAirQualitySummary(buildWeather({ airQuality: null }));
    expect(response.spokenText).toContain('unavailable');
    expect(response.priority).toBe('low');
    expect(response.data?.available).toBe(false);
  });

  it('raises priority for unhealthy air', () => {
    const response = getAirQualitySummary(buildWeather({ airQuality: { current: { us_aqi: 180 } } }));
    expect(response.priority).toBe('high');
    expect(response.data?.level).toBe('Unhealthy');
  });
});

describe('getHourlySummary', () => {
  it('summarises trend, rain timing and UV change', () => {
    const response = getHourlySummary(buildWeather(), { locale: 'en-US', now: FIXTURE_NOW });
    expect(response.spokenText).toContain('Over the next 6 hours');
    expect(response.spokenText).toContain('cooling');
    expect(response.spokenText).toContain('Rain becomes likely around 5 PM.');
    expect(response.spokenText).toContain('UV reaches 5');
    expect(response.data?.trend).toBe('cooling');
    expect(response.data?.peakRainProbability).toBe(60);
  });

  it('handles missing hourly data', () => {
    const response = getHourlySummary(buildWeather({ hourly: {} }));
    expect(response.spokenText).toContain('unavailable');
    expect(response.data?.available).toBe(false);
  });
});

describe('getTomorrowSummary', () => {
  it('summarises tomorrow without narrating every value', () => {
    const response = getTomorrowSummary(buildWeather(), { now: FIXTURE_NOW });
    expect(response.spokenText).toContain('Tomorrow looks rainy');
    expect(response.spokenText).toContain('high of 17 degrees Celsius');
    expect(response.spokenText).toContain('low of 10 degrees Celsius');
    expect(response.spokenText).toContain('Rain is likely');
    expect(response.data?.date).toBe('2026-09-12');
  });

  it('handles missing tomorrow data', () => {
    const response = getTomorrowSummary(buildWeather({ daily: { time: ['2026-09-11'] } }));
    expect(response.spokenText).toContain('unavailable');
    expect(response.data?.available).toBe(false);
  });
});

describe('calendar-day scope at the weather location', () => {
  const DEFAULT_DAYS = [
    { date: '2026-09-10', max: 29, min: 19 },
    { date: '2026-09-11', max: 21, min: 11 },
    { date: '2026-09-12', max: 14, min: 4 },
    { date: '2026-09-13', max: 25, min: 15 },
  ];

  function dayWeather(options: {
    timezone?: string | null;
    days?: Array<{ date: string; max: number; min: number }>;
    currentTime?: string | null;
  } = {}): WeatherPayload {
    const days = options.days ?? DEFAULT_DAYS;
    return {
      ...buildWeather({
        current: { ...DEFAULT_CURRENT, time: options.currentTime ?? `${days[0].date}T13:00` },
        hourly: {},
      }),
      timezone: 'timezone' in options ? options.timezone : 'Europe/London',
      timezone_abbreviation: null,
      utc_offset_seconds: null,
      daily: {
        time: days.map((day) => day.date),
        weather_code: days.map(() => 3),
        temperature_2m_max: days.map((day) => day.max),
        temperature_2m_min: days.map((day) => day.min),
        precipitation_probability_max: days.map(() => 0),
      },
    };
  }

  it('reads today from the weather location calendar, not the daily array position', () => {
    const weather = dayWeather({ currentTime: '2026-09-11T13:00' });
    const response = getTodayBriefing(weather, { now: FIXTURE_NOW });
    expect(response.spokenText).toContain('High around 21 degrees Celsius');
    expect(response.spokenText).toContain('low around 11 degrees Celsius');
    // Index 0 is yesterday in this payload; it must not be presented as today.
    expect(response.spokenText).not.toContain('High around 29');
  });

  it('reads tomorrow by location date even when the daily list starts elsewhere', () => {
    const weather = dayWeather({ currentTime: '2026-09-11T13:00' });
    const response = getTomorrowSummary(weather, { now: FIXTURE_NOW });
    expect(response.data?.date).toBe('2026-09-12');
    expect(response.data?.high).toBe(14);
    expect(response.spokenText).toContain('high of 14 degrees Celsius');
    expect(response.spokenText).toContain('low of 4 degrees Celsius');
  });

  it('uses the weather location timezone, not the device timezone', () => {
    // 2026-09-11 23:30 UTC: Tokyo is already 08:30 on 12 Sep, New York is
    // still 19:30 on 11 Sep. The device zone in this test process is neither.
    const instant = Date.UTC(2026, 8, 11, 23, 30);
    const tokyo = dayWeather({
      timezone: 'Asia/Tokyo',
      days: [
        { date: '2026-09-12', max: 20, min: 10 },
        { date: '2026-09-13', max: 21, min: 11 },
      ],
      currentTime: '2026-09-12T08:30',
    });
    const newYork = dayWeather({
      timezone: 'America/New_York',
      days: [
        { date: '2026-09-10', max: 18, min: 8 },
        { date: '2026-09-11', max: 19, min: 9 },
        { date: '2026-09-12', max: 20, min: 10 },
      ],
      currentTime: '2026-09-11T19:30',
    });
    const original = process.env.TZ;
    try {
      for (const deviceZone of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo', 'Europe/London']) {
        process.env.TZ = deviceZone;
        expect(getTomorrowSummary(tokyo, { now: instant }).data?.date).toBe('2026-09-13');
        expect(getTomorrowSummary(newYork, { now: instant }).data?.date).toBe('2026-09-12');
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it('re-resolves the calendar day when the selected location changes', () => {
    const instant = Date.UTC(2026, 8, 11, 23, 30);
    const tokyo = dayWeather({
      timezone: 'Asia/Tokyo',
      days: [
        { date: '2026-09-12', max: 20, min: 10 },
        { date: '2026-09-13', max: 21, min: 11 },
      ],
    });
    const losAngeles = dayWeather({
      timezone: 'America/Los_Angeles',
      days: [
        { date: '2026-09-11', max: 24, min: 14 },
        { date: '2026-09-12', max: 25, min: 15 },
      ],
    });
    expect(getTomorrowSummary(tokyo, { now: instant }).data?.date).toBe('2026-09-13');
    expect(getTomorrowSummary(losAngeles, { now: instant }).data?.date).toBe('2026-09-12');
  });

  it('crosses local midnight even when the payload clock is stale', () => {
    const stale = dayWeather({ currentTime: '2026-09-11T23:50' });
    // Still 23:50 on 11 Sep in London.
    expect(getTomorrowSummary(stale, { now: Date.UTC(2026, 8, 11, 22, 50) }).data?.date).toBe('2026-09-12');
    // Ten minutes later it is 00:10 on 12 Sep in London; the payload still says
    // 23:50 on 11 Sep, but tomorrow is now 13 Sep.
    const afterMidnight = Date.UTC(2026, 8, 11, 23, 10);
    expect(getTomorrowSummary(stale, { now: afterMidnight }).data?.date).toBe('2026-09-13');
    const today = getTodayBriefing(stale, { now: afterMidnight });
    expect(today.spokenText).toContain('High around 14 degrees Celsius');
    expect(today.spokenText).toContain('low around 4 degrees Celsius');
  });

  it('moves one calendar day across DST instead of adding 24 hours', () => {
    const spring = dayWeather({
      timezone: 'Europe/London',
      days: [
        { date: '2026-03-28', max: 10, min: 2 },
        { date: '2026-03-29', max: 11, min: 3 },
        { date: '2026-03-30', max: 12, min: 4 },
      ],
    });
    // 12:00 GMT on 28 Mar; the next local day is the 23-hour 29 Mar.
    expect(getTomorrowSummary(spring, { now: Date.UTC(2026, 2, 28, 12, 0) }).data?.date).toBe('2026-03-29');
    const autumn = dayWeather({
      timezone: 'Europe/London',
      days: [
        { date: '2026-10-24', max: 10, min: 2 },
        { date: '2026-10-25', max: 11, min: 3 },
        { date: '2026-10-26', max: 12, min: 4 },
      ],
    });
    // 13:00 BST on 24 Oct; the next local day is the 25-hour 25 Oct.
    expect(getTomorrowSummary(autumn, { now: Date.UTC(2026, 9, 24, 12, 0) }).data?.date).toBe('2026-10-25');
  });

  it('falls back to the provider clock when no zone metadata is available', () => {
    const weather = dayWeather({ currentTime: '2026-09-11T13:00' });
    const noZone = {
      ...weather,
      timezone: null,
      timezone_abbreviation: null,
      utc_offset_seconds: null,
    };
    expect(getTomorrowSummary(noZone, { now: Date.UTC(2026, 8, 11, 12, 0) }).data?.date).toBe('2026-09-12');
  });

  it('falls back to utc_offset_seconds when the IANA zone is missing', () => {
    const weather = dayWeather({
      currentTime: '2026-09-12T08:30',
      days: [
        { date: '2026-09-12', max: 20, min: 10 },
        { date: '2026-09-13', max: 21, min: 11 },
      ],
    });
    const offsetOnly = {
      ...weather,
      timezone: null,
      timezone_abbreviation: null,
      utc_offset_seconds: 9 * 60 * 60,
    };
    expect(getTomorrowSummary(offsetOnly, { now: Date.UTC(2026, 8, 11, 23, 30) }).data?.date).toBe('2026-09-13');
  });

  it('reports the limitation when neither a zone nor a location clock is available', () => {
    const weather = dayWeather({ currentTime: '2026-09-11T13:00' });
    const noClock = {
      ...weather,
      timezone: null,
      timezone_abbreviation: null,
      utc_offset_seconds: null,
      current: { ...DEFAULT_CURRENT, time: null },
    };
    const response = getTomorrowSummary(noClock, { now: FIXTURE_NOW });
    expect(response.data?.available).toBe(false);
    expect(response.spokenText).toContain('unavailable');
  });
});

describe('getTodayBriefing', () => {
  it('assembles a concise spoken rundown of the day', () => {
    const response = getTodayBriefing(buildWeather(), { locationName: 'London', locale: 'en-US', now: FIXTURE_NOW });
    expect(response.intent).toBe(DAYMARK_INTENTS.today);
    expect(response.spokenText).toContain('18 degrees Celsius in London');
    expect(response.spokenText).toContain('Rain is likely later today');
    expect(response.spokenText).toContain('High around 19 degrees Celsius');
    expect(response.spokenText).toContain('low around 11 degrees Celsius.');
    expect(response.spokenText).toContain('UV is moderate.');
    // Good air quality is not read aloud; it stays in the cards.
    expect(response.spokenText).not.toContain('Air quality');
    expect((response.spokenText.match(/\S+/g) ?? []).length).toBeLessThanOrEqual(45);
    expect(response.data?.current).toBeTruthy();
    expect(response.data?.rain).toBeTruthy();
  });

  it('reads air quality only when it is not simply good', () => {
    const moderate = getTodayBriefing(buildWeather({ airQuality: { current: { us_aqi: 80 } } }), {
      locationName: 'London',
      locale: 'en',
      now: FIXTURE_NOW,
    });
    expect(moderate.spokenText).toContain('Air quality is moderate.');
  });

  it('omits unavailable sections and escalates priority when needed', () => {
    const quiet = getTodayBriefing(buildWeather({ airQuality: null, hourly: {} }), { now: FIXTURE_NOW });
    expect(quiet.spokenText).not.toContain('Air quality');
    const stormy = getTodayBriefing(buildWeather({
      current: { ...DEFAULT_CURRENT, precipitation: 0.8 },
      hourly: { ...DEFAULT_HOURLY, precipitation_probability: HOURS.map(() => 80) },
      airQuality: { current: { us_aqi: 180 } },
    }), { now: FIXTURE_NOW });
    expect(stormy.priority).toBe('high');
    expect(stormy.spokenText).toContain('Air quality is');
  });
});

describe('alerts integration', () => {
  const windy = buildWeather({
    hourly: {
      ...DEFAULT_HOURLY,
      wind_speed_10m: HOURS.map(() => 10),
      wind_gusts_10m: HOURS.map((_, index) => (index === 9 ? 110 : 15)),
    },
  });

  it('reports no severe weather when nothing crosses the thresholds', () => {
    const response = getAlertsSummary(buildWeather());
    expect(response.intent).toBe(DAYMARK_INTENTS.alerts);
    expect(response.spokenText).toContain('No severe weather');
    expect(response.priority).toBe('low');
    expect(response.data?.count).toBe(0);
  });

  it('surfaces a forecast-derived wind risk with an honest label', () => {
    const response = getAlertsSummary(windy, { locale: 'en-US' });
    expect(response.intent).toBe(DAYMARK_INTENTS.alerts);
    expect(response.spokenText).toContain('Strong winds expected');
    expect(response.displayText).toContain('Severe risk');
    expect(response.priority).toBe('high');
    expect(response.data?.count).toBe(1);
  });

  it('includes a risk near the start of the today briefing and omits it when clear', () => {
    const windyBriefing = getTodayBriefing(windy, { locationName: 'London', locale: 'en-US', now: FIXTURE_NOW });
    expect(windyBriefing.spokenText).toContain('Strong winds expected');
    expect(windyBriefing.spokenText.indexOf('Strong winds expected')).toBeLessThan(windyBriefing.spokenText.indexOf('Rain'));
    expect(windyBriefing.data?.alerts).toBeTruthy();

    const clearBriefing = getTodayBriefing(buildWeather(), { locationName: 'London', locale: 'en-US', now: FIXTURE_NOW });
    expect(clearBriefing.spokenText).not.toContain('Strong winds');
    expect(clearBriefing.spokenText).not.toContain('No severe weather');
  });
});

describe('robustness and privacy', () => {
  it('degrades gracefully when almost everything is missing', () => {
    const sparse: WeatherPayload = { current: { time: '2026-09-11T13:00' } };
    expectValidResponse(getCurrentConditions(sparse), DAYMARK_INTENTS.current);
    expectValidResponse(getRainSummary(sparse), DAYMARK_INTENTS.rain);
    expectValidResponse(getUVSummary(sparse), DAYMARK_INTENTS.uv);
    expectValidResponse(getAirQualitySummary(sparse), DAYMARK_INTENTS.airQuality);
    expectValidResponse(getHourlySummary(sparse), DAYMARK_INTENTS.hours);
    expectValidResponse(getTomorrowSummary(sparse), DAYMARK_INTENTS.tomorrow);
    expectValidResponse(getTodayBriefing(sparse), DAYMARK_INTENTS.today);
  });

  it('never exposes coordinates in any response', () => {
    const responses = Object.values(DAYMARK_INTENTS).map((intent) => getIntentResponse(intent, buildWeather()));
    for (const response of responses) {
      const serialized = JSON.stringify(response);
      expect(serialized).not.toContain('latitude');
      expect(serialized).not.toContain('longitude');
      expect(serialized).not.toContain('51.51');
      expect(serialized).not.toContain('-0.13');
    }
  });
});

describe('resolveIntentTranscript', () => {
  it('normalizes transcripts without storing them', () => {
    expect(normalizeTranscript("  What's the UV?!  ")).toBe("what's the uv");
    expect(normalizeTranscript('Air-Quality   NOW')).toBe('air quality now');
  });

  it('strips hostile markup so a transcript can only render as inert text', () => {
    // V2 voice is Android-native only, so the Ask Daymark panel is the sole
    // transcript sink (the web/PWA has no voice surface). Normalization keeps
    // only letters/digits/apostrophes/hyphens/spaces, which is what makes the
    // rendered transcript inert; this replaces the former browser E2E check.
    expect(normalizeTranscript('<img src=x onerror="window.__xss=1">'))
      .toBe('img src x onerror window xss 1');
    expect(normalizeTranscript('<script>alert(1)</script>')).toBe('script alert 1 script');
    for (const hostile of ['<img src=x onerror=alert(1)>', 'javascript:alert(1)', '<b>rain</b>']) {
      expect(normalizeTranscript(hostile)).not.toMatch(/[<>:"/]/);
    }
  });

  it.each([
    ["what's the weather today", 'daymark.today'],
    ['tell me about today', 'daymark.today'],
    ['what is the weather', 'daymark.today'],
    ['will it rain', 'daymark.rain'],
    ['when will it rain', 'daymark.rain'],
    ['do I need an umbrella', 'daymark.rain'],
    ["what's the uv", 'daymark.uv'],
    ['do I need sun protection', 'daymark.uv'],
    ['when should I use sunscreen', 'daymark.uv'],
    ['how is the air', 'daymark.air_quality'],
    ["what's the air quality", 'daymark.air_quality'],
    ['is there any severe weather', 'daymark.alerts'],
    ['any warnings today', 'daymark.alerts'],
    ['is the weather dangerous', 'daymark.alerts'],
    ["what's it like now", 'daymark.current'],
    ["what's the temperature", 'daymark.current'],
    ['what about the next few hours', 'daymark.hours'],
    ["what's happening later", 'daymark.hours'],
    ["what's tomorrow like", 'daymark.tomorrow'],
    ['weather tomorrow', 'daymark.tomorrow'],
  ])('maps "%s" to %s', (phrase, intent) => {
    expect(resolveIntentTranscript(phrase)).toBe(intent);
  });

  it('prioritises day words over weather phenomena', () => {
    expect(resolveIntentTranscript('will it rain tomorrow')).toBe(DAYMARK_INTENTS.tomorrow);
    expect(resolveIntentTranscript('uv tomorrow')).toBe(DAYMARK_INTENTS.tomorrow);
  });

  it('returns null for unknown questions without inventing an answer', () => {
    expect(resolveIntentTranscript('what is the meaning of life')).toBeNull();
    expect(resolveIntentTranscript('')).toBeNull();
    expect(resolveIntentTranscript(undefined)).toBeNull();
    expect(UNKNOWN_INTENT_MESSAGE).toContain('rain');
  });

  it('answers rain and sun-protection timing in the selected location clock', () => {
    const tokyo = buildWeather({ current: { ...DEFAULT_CURRENT, time: '2026-09-11T09:00', uv_index: 1 } });
    const rainIntent = resolveIntentTranscript('When will it rain?');
    const uvIntent = resolveIntentTranscript('When do I need sun protection?');
    expect(rainIntent).toBe(DAYMARK_INTENTS.rain);
    expect(uvIntent).toBe(DAYMARK_INTENTS.uv);
    const rain = getIntentResponse(rainIntent as DaymarkIntentId, tokyo, {
      locationName: 'Tokyo',
      locale: 'en-US',
      now: Date.UTC(2026, 8, 11, 8, 0),
    });
    expect(rain.spokenText).toContain('5 PM');
    const uv = getIntentResponse(uvIntent as DaymarkIntentId, tokyo, {
      locationName: 'Tokyo',
      locale: 'en-US',
      now: Date.UTC(2026, 8, 11, 8, 0),
    });
    expect(uv.spokenText).toContain('between 11 AM and 5 PM');
  });
});


describe('getWindSummary', () => {
  it('reports a breeze and meaningful gusts', () => {
    const response = getWindSummary(buildWeather(), { locale: 'en' });
    expect(response.intent).toBe(DAYMARK_INTENTS.wind);
    expect(response.spokenText).toContain('14');
    expect(response.spokenText).toContain('30');
    expect(response.data?.speedKph).toBe(14);
    expect(response.data?.gustsKph).toBe(30);
  });

  it('does not repeat a gust that is close to the mean wind', () => {
    const response = getWindSummary(buildWeather({ current: { wind_speed_10m: 18, wind_gusts_10m: 21 } }), { locale: 'en' });
    expect(response.spokenText).toContain('18');
    expect(response.spokenText).not.toContain('21');
  });

  it('describes calm air', () => {
    const response = getWindSummary(buildWeather({ current: { wind_speed_10m: 2, wind_gusts_10m: 3 } }), { locale: 'en' });
    expect(response.spokenText.toLowerCase()).toContain('very little wind');
    expect(response.data?.speedKph).toBe(2);
  });

  it('reports unavailable rather than inventing a wind value', () => {
    const response = getWindSummary(buildWeather({ current: { temperature_2m: 18 } }), { locale: 'en' });
    expect(response.data?.available).toBe(false);
    expect(response.spokenText.toLowerCase()).toContain('unavailable');
  });
});

describe('compound transcript intents', () => {
  it('returns rain only', () => {
    expect(resolveIntentTranscripts('is it raining?')).toEqual([DAYMARK_INTENTS.rain]);
  });

  it('returns temperature only', () => {
    expect(resolveIntentTranscripts('what is the temperature?')).toEqual([DAYMARK_INTENTS.current]);
  });

  it('returns wind only', () => {
    expect(resolveIntentTranscripts('how windy is it?')).toEqual([DAYMARK_INTENTS.wind]);
  });

  it('keeps every subject of a compound question', () => {
    const intents = resolveIntentTranscripts(
      'will it rain, what is the temperature and how windy is it?',
    );
    expect(intents).toEqual([DAYMARK_INTENTS.rain, DAYMARK_INTENTS.wind, DAYMARK_INTENTS.current]);
  });

  it('drops the umbrella today intent when specific subjects were asked', () => {
    expect(resolveIntentTranscripts("what's the weather and will it rain?"))
      .toEqual([DAYMARK_INTENTS.rain]);
  });

  it('keeps the single-intent resolver behaviour', () => {
    expect(resolveIntentTranscript('how windy is it?')).toBe(DAYMARK_INTENTS.wind);
    expect(resolveIntentTranscript('')).toBeNull();
  });
});

describe('getCombinedIntentResponse', () => {
  const question = 'will it rain, what is the temperature and how windy is it?';

  it('answers every requested field from available data', () => {
    const intents = resolveIntentTranscripts(question);
    const response = getCombinedIntentResponse(intents, buildWeather(), { locale: 'en' });
    expect(response.intents).toEqual(intents);
    expect(response.spokenText.toLowerCase()).toContain('rain');
    expect(response.spokenText).toContain('14');
    expect(response.spokenText).toContain('18');
    const data = response.data as { responses?: Array<{ intent: string; data?: { available?: boolean } }> };
    expect(data.responses?.map((entry) => entry.intent)).toEqual(intents);
  });

  it('does not fabricate a missing wind value', () => {
    const intents = [DAYMARK_INTENTS.wind, DAYMARK_INTENTS.current];
    const response = getCombinedIntentResponse(intents, buildWeather({ current: { temperature_2m: 18 } }), { locale: 'en' });
    expect(response.data?.available).toBe(false);
    const data = response.data as { responses?: Array<{ intent: string; data?: { available?: boolean } }> };
    expect(data.responses?.find((entry) => entry.intent === DAYMARK_INTENTS.wind)?.data?.available).toBe(false);
  });

  it('keeps single-intent responses byte-for-byte compatible', () => {
    const single = getCombinedIntentResponse([DAYMARK_INTENTS.rain], buildWeather(), { locale: 'en' });
    const direct = getIntentResponse(DAYMARK_INTENTS.rain, buildWeather(), { locale: 'en' });
    expect(single).toEqual(direct);
  });
});

describe('compound intent edge cases (synthetic payloads)', () => {
  it('rejects a non-numeric wind speed instead of rounding it into a value', () => {
    const response = getWindSummary(
      buildWeather({ current: { temperature_2m: 18, wind_speed_10m: 'strong' as unknown as number } }),
      { locale: 'en' },
    );
    expect(response.data?.available).toBe(false);
    expect(response.spokenText.toLowerCase()).toContain('unavailable');
    expect(response.spokenText).not.toContain('NaN');
  });

  it('keeps a numeric speed when only the gust value is malformed', () => {
    const response = getWindSummary(
      buildWeather({ current: { temperature_2m: 18, wind_speed_10m: 12, wind_gusts_10m: 'gusty' as unknown as number } }),
      { locale: 'en' },
    );
    expect(response.data?.speedKph).toBe(12);
    expect(response.spokenText).toContain('12');
    expect(response.spokenText).not.toContain('NaN');
  });

  it('answers available subjects when one compound subject has malformed data', () => {
    const intents = [DAYMARK_INTENTS.rain, DAYMARK_INTENTS.wind, DAYMARK_INTENTS.current];
    const response = getCombinedIntentResponse(
      intents,
      buildWeather({ current: { temperature_2m: 18, wind_speed_10m: 'strong' as unknown as number } }),
      { locale: 'en' },
    );
    const data = response.data as { available?: boolean; responses?: Array<{ intent: string; data?: { available?: boolean } }> };
    expect(data.available).toBe(false);
    expect(data.responses?.find((entry) => entry.intent === DAYMARK_INTENTS.wind)?.data?.available).toBe(false);
    expect(response.spokenText.toLowerCase()).toContain('rain');
    expect(response.spokenText).toContain('18');
    expect(response.spokenText).not.toContain('NaN');
  });

  it('reports a missing temperature as unavailable while still answering wind and rain', () => {
    const intents = [DAYMARK_INTENTS.rain, DAYMARK_INTENTS.current, DAYMARK_INTENTS.wind];
    const response = getCombinedIntentResponse(
      intents,
      buildWeather({ current: { wind_speed_10m: 9 } }),
      { locale: 'en' },
    );
    const data = response.data as { available?: boolean; responses?: Array<{ intent: string; data?: { available?: boolean } }> };
    expect(data.available).toBe(false);
    expect(data.responses?.find((entry) => entry.intent === DAYMARK_INTENTS.current)?.data?.available).toBe(false);
    expect(response.spokenText.toLowerCase()).toContain('wind');
    expect(response.spokenText).not.toContain('NaN');
    expect(response.spokenText.toLowerCase()).not.toContain('undefined');
  });
});

/*
 * V2.5 corpus remediation regressions (fix/v25-intent-locale-parser).
 * EN prompts U181/U182/U200 are the PROPOSED-200 corpus rows. Every FR/ES
 * phrase here is an authored test string, not a human-sourced utterance.
 */
describe('today overview kept in compound questions', () => {
  const T = DAYMARK_INTENTS;
  const asSet = (text: string) => [...resolveIntentTranscripts(text)].sort();
  const sorted = (...ids: string[]) => [...ids].sort();

  it.each([
    ["Give me today's briefing, including rain and wind.", [T.today, T.rain, T.wind]], // U181
    ["What's today's weather, will it rain, and how windy will it be?", [T.today, T.rain, T.wind]], // U182
    ["What's today's forecast for rain and wind?", [T.today, T.rain, T.wind]], // U200
  ])('corpus row %s keeps today', (text, intents) => {
    expect(asSet(text)).toEqual(sorted(...intents));
  });

  it.each([
    // English
    ["What's today's forecast, and will it rain?", [T.today, T.rain]],
    ["Give me today's briefing and tell me how windy it is.", [T.today, T.wind]],
    ["Today's weather please, with the rain and the wind.", [T.today, T.rain, T.wind]],
    // French (authored)
    ["Quelle est la météo d'aujourd'hui, et va-t-il pleuvoir ?", [T.today, T.rain]],
    ["Donne-moi la météo d'aujourd'hui et dis-moi s'il y a du vent.", [T.today, T.wind]],
    ["Donne-moi la météo d'aujourd'hui, avec la pluie et le vent.", [T.today, T.rain, T.wind]],
    // Spanish (authored)
    ['¿Cuál es el pronóstico de hoy? ¿Va a llover?', [T.today, T.rain]],
    ['Dame el pronóstico de hoy y dime si hay viento.', [T.today, T.wind]],
    ['Dame el pronóstico de hoy con lluvia y viento.', [T.today, T.rain, T.wind]],
  ])('%s', (text, intents) => {
    expect(asSet(text)).toEqual(sorted(...intents));
  });

  it.each([
    ['Will it rain today?', [T.rain]],
    ['Is it windy today?', [T.wind]],
    ["What's the UV and air quality today?", [T.uv, T.airQuality]], // U197
    ['Any warnings for today?', [T.alerts]], // U124
    ["What's the weather and will it rain?", [T.rain]],
    ["Va-t-il pleuvoir aujourd'hui ?", [T.rain]],
    ['¿Va a llover hoy?', [T.rain]],
  ])('plain day reference still drops today: %s', (text, intents) => {
    expect(asSet(text)).toEqual(sorted(...intents));
  });

  it('keeps single today questions unchanged', () => {
    expect(resolveIntentTranscripts("What's today's forecast?")).toEqual([T.today]);
  });
});

describe('Spanish mañana and French matin', () => {
  const T = DAYMARK_INTENTS;
  it('"por la mañana" / "esta mañana" mean morning, not tomorrow', () => {
    expect(resolveIntentTranscripts('por la mañana hace frío')).toEqual([T.current]);
    expect(resolveIntentTranscripts('¿Llovió esta mañana?')).not.toContain(T.tomorrow);
    expect(resolveIntentTranscripts('¿Va a llover esta mañana?')).toEqual([T.rain]);
  });
  it('"mañana" alone and "mañana por la mañana" still mean tomorrow', () => {
    expect(resolveIntentTranscripts('¿Qué tiempo hará mañana?')).toContain(T.tomorrow);
    expect(resolveIntentTranscripts('¿Va a llover mañana por la mañana?')).toEqual([T.tomorrow, T.rain]);
  });
  it('French "ce matin" is not tomorrow, "demain matin" is', () => {
    expect(resolveIntentTranscripts('il fait froid ce matin')).toEqual([T.current]);
    expect(resolveIntentTranscripts('va-t-il pleuvoir demain matin ?')).toEqual([T.tomorrow, T.rain]);
  });
});

describe('Spanish and French temperature constructions', () => {
  const T = DAYMARK_INTENTS;
  it.each([
    ['hace calor', [T.current]],
    ['¿Hace frío ahora?', [T.current]],
    ['hace mucho calor', [T.current]],
    ['il fait chaud', [T.current]],
    ['Est-ce qu’il fait froid ?', [T.current]],
    ['Fait-il chaud dehors ?', [T.current]],
    ["il fait chaud aujourd'hui", [T.current]],
  ])('%s → current', (text, intents) => {
    expect(resolveIntentTranscripts(text)).toEqual(intents);
  });
  it('"hará calor mañana" is a tomorrow question, like "will tomorrow be warm?"', () => {
    expect(resolveIntentTranscripts('¿Hará calor mañana?')).toEqual([T.tomorrow]);
    expect(resolveIntentTranscripts('Will tomorrow be warm?')).toEqual([T.tomorrow]);
    expect(resolveIntentTranscripts('Fera-t-il chaud demain ?')).toEqual([T.tomorrow]);
  });
  it('recognises present/future rain verbs and storms', () => {
    expect(resolveIntentTranscripts('il pleut')).toEqual([T.rain]);
    expect(resolveIntentTranscripts('¿Llueve?')).toEqual([T.rain]);
    expect(resolveIntentTranscripts("il y a de l'orage")).toEqual([T.rain]);
    expect(resolveIntentTranscripts('¿Habrá tormenta?')).toEqual([T.rain]);
  });
});

describe('current conditions scoped by another time (EN/FR/ES equivalents)', () => {
  const T = DAYMARK_INTENTS;
  it.each([
    ["What's the temperature tomorrow?", [T.tomorrow]],
    ['Quelle sera la température demain ?', [T.tomorrow]],
    ['¿Cuál será la temperatura mañana?', [T.tomorrow]],
    ['Quel temps fera-t-il demain ?', [T.tomorrow]],
    ['¿Qué tiempo hará mañana?', [T.tomorrow]],
    ["What's it like over the next few hours?", [T.hours]],
    ['Quel temps pour les prochaines heures ?', [T.hours]],
    ['¿Qué tiempo hará en las próximas horas?', [T.hours]],
    ["What's the temperature this afternoon?", [T.hours]],
  ])('%s', (text, intents) => {
    expect(resolveIntentTranscripts(text)).toEqual(intents);
  });

  it('a generic "what is the weather" frame with an explicit today is the today overview', () => {
    expect(resolveIntentTranscripts("What's the weather today?")).toEqual([T.today]);
    expect(resolveIntentTranscripts("Quel temps fait-il aujourd'hui ?")).toEqual([T.today]);
    expect(resolveIntentTranscripts('¿Qué tiempo hace hoy?')).toEqual([T.today]);
    // With no other scope it still asks about now.
    expect(resolveIntentTranscripts('Quel temps fait-il ?')).toEqual([T.current]);
    expect(resolveIntentTranscripts('¿Qué tiempo hace?')).toEqual([T.current]);
  });

  it('explicit "now" keeps current conditions next to another scope', () => {
    expect(resolveIntentTranscripts("What's the temperature now and tomorrow?")).toEqual([T.tomorrow, T.current]);
    expect(resolveIntentTranscripts('Quelle température fait-il maintenant ?')).toEqual([T.current]);
  });

  it('is judged per clause (PROPOSED-200 U194 keeps current)', () => {
    expect(resolveIntentTranscripts("Will it rain this afternoon and what's the temperature?"))
      .toEqual([T.rain, T.hours, T.current]);
  });

  it('recognises present-tense temperature and condition questions in all three languages', () => {
    expect(resolveIntentTranscripts('Is it cold this morning?')).toEqual([T.current]);
    expect(resolveIntentTranscripts('Is it foggy?')).toEqual([T.current]);
    expect(resolveIntentTranscripts('Y a-t-il du brouillard ?')).toEqual([T.current]);
    expect(resolveIntentTranscripts('¿Hay niebla?')).toEqual([T.current]);
    expect(resolveIntentTranscripts('Will it be foggy tomorrow?')).toEqual([T.tomorrow]);
  });

  it('French "rafales" are gusts', () => {
    expect(resolveIntentTranscripts('Y a-t-il des rafales ?')).toEqual([T.wind]);
  });
});

describe('compound answers with the explicit today overview', () => {
  const T = DAYMARK_INTENTS;
  it.each(['en', 'fr', 'es'])('leads with the briefing and never repeats a sentence (%s)', (locale) => {
    const intents = [T.rain, T.wind, T.today];
    const response = getCombinedIntentResponse(intents, buildWeather(), { locale, locationName: 'London', now: FIXTURE_NOW });
    const briefing = getIntentResponse(T.today, buildWeather(), { locale, locationName: 'London', now: FIXTURE_NOW });
    const wind = getIntentResponse(T.wind, buildWeather(), { locale, locationName: 'London', now: FIXTURE_NOW });
    expect(response.spokenText.startsWith(briefing.spokenText)).toBe(true);
    expect(response.spokenText).toContain(wind.spokenText);
    const sentences = response.spokenText.split(/(?<=[.!?])\s+/);
    expect(new Set(sentences).size).toBe(sentences.length);
    expect(response.intents).toEqual(intents);
    expect((response.data?.responses as unknown[]).length).toBe(3);
  });

  it('still answers the subject when the briefing leaves it out (no rain expected)', () => {
    const dry = buildWeather({ hourly: { ...DEFAULT_HOURLY, precipitation_probability: DEFAULT_HOURLY.precipitation_probability.map(() => 0) } });
    const response = getCombinedIntentResponse([T.rain, T.today], dry, { locale: 'en', now: FIXTURE_NOW });
    expect(response.spokenText).toContain("Rain isn't expected for the rest of today.");
  });

  it('spoken wind copy has no leading space', () => {
    for (const locale of ['en', 'fr', 'es']) {
      const response = getIntentResponse(T.wind, buildWeather(), { locale, now: FIXTURE_NOW });
      expect(response.spokenText).toBe(response.spokenText.trim());
    }
  });
});
