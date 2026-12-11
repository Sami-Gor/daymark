// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { CurrentWeather } from './CurrentWeather';
import { deriveDayCue } from '@/lib/day-cue';
import { LocaleProvider } from '@/hooks/use-locale';
import type { Place, WeatherPayload } from '@/lib/weather';

/*
 * The card is bound to the `place`/`weather` pair owned by App. The 2026-12-09
 * device run answered about Paris while the card stayed on Hillingdon because
 * the resolved place never reached App; these tests pin the rendering half of
 * that contract, and AskDaymark.test.tsx pins the callback half.
 */

const HILLINGDON: Place = { name: 'Hillingdon', latitude: 51.55, longitude: -0.45 } as Place;
const PARIS: Place = { name: 'Paris', latitude: 48.85, longitude: 2.35 } as Place;

function payload(temperature: number, code: number, time = '2026-12-09T11:00'): WeatherPayload {
  return {
    latitude: 48.85,
    longitude: 2.35,
    timezone: 'Europe/Paris',
    timezone_abbreviation: 'CET',
    utc_offset_seconds: 3600,
    current: { time, temperature_2m: temperature, apparent_temperature: temperature - 2, weather_code: code },
    hourly: {},
    daily: {
      time: ['2026-12-09', '2026-12-10'],
      weather_code: [code, code],
      temperature_2m_max: [11, 9],
      temperature_2m_min: [4, 3],
    },
  } as unknown as WeatherPayload;
}

function view(place: Place, weather: WeatherPayload) {
  return (
    <CurrentWeather
      place={place}
      weather={weather}
      unit="celsius"
      dayCue={deriveDayCue(weather)}
      updatedLabel="Updated 11 AM"
      isLocating={false}
      onFindMe={() => {}}
      onSelectPlace={() => {}}
      onSpokenPlace={() => {}}
    />
  );
}

function renderWithLocale(node: ReactNode) {
  return render(<LocaleProvider>{node}</LocaleProvider>);
}

afterEach(cleanup);

describe('CurrentWeather card follows the selected place', () => {
  it('shows the local city and its temperature', () => {
    renderWithLocale(view(HILLINGDON, payload(10, 3)));
    expect(screen.getByTestId('text-current-city').textContent).toBe('Hillingdon');
    expect(screen.getByTestId('text-current-temperature').textContent).toContain('10');
  });

  it('switches heading and values to Paris when the place/payload pair changes', () => {
    const { rerender } = renderWithLocale(view(HILLINGDON, payload(10, 3)));
    expect(screen.getByTestId('text-current-city').textContent).toBe('Hillingdon');

    rerender(<LocaleProvider>{view(PARIS, payload(5, 61))}</LocaleProvider>);

    expect(screen.getByTestId('text-current-city').textContent).toBe('Paris');
    expect(screen.getByTestId('text-current-temperature').textContent).toContain('5');
    expect(screen.getByTestId('text-current-temperature').textContent).not.toContain('10');
    // Condition text comes from the new payload too (61 = rain).
    expect(screen.getByText(/rain/i)).toBeTruthy();
  });
});
