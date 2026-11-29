import { expect, test } from '../support/fixtures';
import { CANONICAL_FORECAST } from '../support/test-data';
import type { Page } from '@playwright/test';

/*
 * Temperature-unit preference: Celsius by default, persisted client-side under
 * daymark.unit, and applied to the visible forecast, accessible names and the
 * unit controls. Spoken phrases are covered in the Vitest intent tests.
 */

const UNIT_BUTTONS = {
  en: {
    celsius: '°C, Temperature unit: Celsius',
    fahrenheit: '°F, Temperature unit: Fahrenheit',
  },
  fr: {
    celsius: '°C, unité de température : Celsius',
    fahrenheit: '°F, unité de température : Fahrenheit',
  },
  es: {
    celsius: '°C, unidad de temperatura: Celsius',
    fahrenheit: '°F, unidad de temperatura: Fahrenheit',
  },
} as const;

function hourlyValues(unit: 'C' | 'F'): string[] {
  return unit === 'F'
    ? ['69°F', '70°F', '70°F', '69°F', '68°F']
    : ['20°C', '21°C', '21°C', '21°C', '20°C'];
}

function dailyValues(unit: 'C' | 'F'): Array<[string, string]> {
  return unit === 'F'
    ? [['70°F', '54°F'], ['66°F', '52°F'], ['72°F', '55°F']]
    : [['21°C', '12°C'], ['19°C', '11°C'], ['22°C', '13°C']];
}

async function expectTemperatureSurfaces(page: Page, unit: 'C' | 'F'): Promise<void> {
  const fahrenheit = unit === 'F';
  const hourlyAria = fahrenheit
    ? 'Hourly temperature from 68 degrees Fahrenheit to 70 degrees Fahrenheit'
    : 'Hourly temperature from 20 degrees Celsius to 21 degrees Celsius';

  await expect(page.getByTestId('text-current-temperature')).toHaveText(fahrenheit ? '69°F' : '20°C');
  await expect(page.getByTestId('feels-like-temperature')).toHaveText(fahrenheit ? '66°F' : '19°C');
  await expect(page.getByTestId('list-hourly-forecast')).toHaveAttribute('aria-label', hourlyAria);
  await expect(page.getByTestId('list-hourly-forecast').getByText(/^\d+°[CF]$/)).toHaveText(hourlyValues(unit));

  const daily = dailyValues(unit);
  for (let index = 0; index < daily.length; index += 1) {
    const row = page.getByTestId(`row-forecast-${index}`);
    await expect(row.getByText(daily[index][0], { exact: true })).toBeVisible();
    await expect(row.getByText(daily[index][1], { exact: true })).toBeVisible();
  }

  await expect(page.getByTestId('detail-dew-point').getByText(fahrenheit ? '54°F' : '12°C', { exact: true })).toBeVisible();
  await expect(page.getByTestId('micro-row-temperature')).toContainText(fahrenheit ? '69°F' : '20°C');
  await expect(page.getByTestId('micro-row-temperature')).toContainText(fahrenheit ? '0°F' : '0°C');
}

async function captureFirstPaint(page: Page, unit: 'C' | 'F'): Promise<void> {
  await page.addInitScript((stored: 'C' | 'F') => {
    try {
      if (stored === 'F') window.localStorage.setItem('daymark.unit', 'F');
      else window.localStorage.removeItem('daymark.unit');
    } catch {
      // Storage unavailable: the app defaults to Celsius.
    }
    type Surface = { id: string; text: string; aria: string[] };
    type Frame = { surfaces: Surface[]; celsius: string | null; fahrenheit: string | null };
    const frames: Frame[] = [];
    (window as unknown as { __unitFrames: Frame[] }).__unitFrames = frames;
    let previousKey = '';
    const selectors = [
      '[data-testid="text-current-temperature"]',
      '[data-testid="feels-like-temperature"]',
      '[data-testid="list-hourly-forecast"]',
      '[data-testid^="row-forecast-"]',
      '[data-testid="detail-dew-point"]',
      '[data-testid^="micro-row-"]',
      'article[data-testid^="alert-"]',
    ];
    const record = () => {
      const elements: Array<{ id: string; element: Element }> = [];
      for (const selector of selectors) {
        document.querySelectorAll(selector).forEach((element, index) => {
          elements.push({ id: `${selector}#${index}`, element });
        });
      }
      const surfaces: Surface[] = elements.map(({ id, element }) => {
        const aria = [
          element.getAttribute('aria-label'),
          ...Array.from(element.querySelectorAll('[aria-label]')).map((child) => child.getAttribute('aria-label')),
        ].filter((value): value is string => Boolean(value));
        return { id, text: element.textContent ?? '', aria };
      });
      const celsius = document.querySelector('[data-testid="button-unit-celsius"]')?.getAttribute('aria-pressed') ?? null;
      const fahrenheit = document.querySelector('[data-testid="button-unit-fahrenheit"]')?.getAttribute('aria-pressed') ?? null;
      if (surfaces.length === 0 && celsius === null && fahrenheit === null) return;
      const key = JSON.stringify({ surfaces, celsius, fahrenheit });
      if (key === previousKey) return;
      previousKey = key;
      frames.push({ surfaces, celsius, fahrenheit });
    };
    const observer = new MutationObserver(record);
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    record();
    document.addEventListener('DOMContentLoaded', record);
  }, unit);

  await page.goto('/');
  await expect(page.getByTestId('text-current-temperature')).toHaveText(unit === 'F' ? '69°F' : '20°C');

  const frames = await page.evaluate(() => (window as unknown as {
    __unitFrames: Array<{
      surfaces: Array<{ id: string; text: string; aria: string[] }>;
      celsius: string | null;
      fahrenheit: string | null;
    }>;
  }).__unitFrames);
  expect(frames.length).toBeGreaterThan(0);
  const numericCelsius = /\d+(?:\.\d+)?\s*(?:°\s*C|degrees?\s+Celsius)\b/i;
  const numericFahrenheit = /\d+(?:\.\d+)?\s*(?:°\s*F|degrees?\s+Fahrenheit)\b/i;
  const wrongUnitValue = unit === 'F' ? numericCelsius : numericFahrenheit;
  const expectedUnitValue = unit === 'F' ? numericFahrenheit : numericCelsius;
  for (const frame of frames) {
    for (const surface of frame.surfaces) {
      for (const value of [surface.text, ...surface.aria]) {
        expect(value, `${surface.id} must not expose the non-selected unit`).not.toMatch(wrongUnitValue);
      }
    }
    if (frame.celsius !== null) expect(frame.celsius).toBe(unit === 'C' ? 'true' : 'false');
    if (frame.fahrenheit !== null) expect(frame.fahrenheit).toBe(unit === 'F' ? 'true' : 'false');
  }
  expect(frames.some((frame) => frame.surfaces.some((surface) =>
    [surface.text, ...surface.aria].some((value) => expectedUnitValue.test(value))))).toBe(true);
}

test.describe('temperature-unit persistence', () => {
  test('defaults to Celsius when no unit is stored', async ({ dashboard, page }) => {
    await page.addInitScript(() => window.localStorage.removeItem('daymark.unit'));
    await dashboard.open();
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.celsius })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit })).toHaveAttribute('aria-pressed', 'false');
    await expect(dashboard.celsiusButton).toHaveText('°C');
    await expect(dashboard.fahrenheitButton).toHaveText('°F');
    expect(await page.evaluate(() => window.localStorage.getItem('daymark.unit'))).toBeNull();
  });

  test('selecting Fahrenheit persists and survives reload', async ({ dashboard, page }) => {
    await dashboard.open();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('20°C');

    await page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit }).click();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('69°F');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.celsius })).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.localStorage.getItem('daymark.unit'))).toBe('F');
    expect(await page.evaluate(() => Object.keys(window.localStorage).sort())).toEqual(['daymark.unit']);
    await expectTemperatureSurfaces(page, 'F');

    await page.reload();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('69°F');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.localStorage.getItem('daymark.unit'))).toBe('F');
    await expectTemperatureSurfaces(page, 'F');
  });

  test('selecting Celsius persists and survives reload', async ({ dashboard, page }) => {
    await dashboard.open();
    await page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit }).click();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('69°F');
    await page.reload();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('69°F');

    await page.getByRole('button', { name: UNIT_BUTTONS.en.celsius }).click();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('20°C');
    expect(await page.evaluate(() => window.localStorage.getItem('daymark.unit'))).toBe('C');
    await expectTemperatureSurfaces(page, 'C');

    await page.reload();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('20°C');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.celsius })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit })).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.localStorage.getItem('daymark.unit'))).toBe('C');
    await expectTemperatureSurfaces(page, 'C');
  });

  for (const locale of ['fr', 'es'] as const) {
    test(`localized unit controls keep the visible label in the accessible name (${locale})`, async ({ dashboard, page }) => {
      await dashboard.open();
      await dashboard.setLanguage(locale);
      const names = UNIT_BUTTONS[locale];
      const celsiusButton = page.getByRole('button', { name: names.celsius });
      const fahrenheitButton = page.getByRole('button', { name: names.fahrenheit });
      await expect(celsiusButton).toHaveText('°C');
      await expect(fahrenheitButton).toHaveText('°F');
      await expect(celsiusButton).toHaveAttribute('aria-pressed', 'true');
      await fahrenheitButton.click();
      await expect(fahrenheitButton).toHaveAttribute('aria-pressed', 'true');
      await expect(celsiusButton).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('text-current-temperature')).toHaveText('69°F');
      expect(await page.evaluate(() => window.localStorage.getItem('daymark.unit'))).toBe('F');
    });
  }

  test('a stored Fahrenheit preference is used on first paint without a Celsius frame', async ({ page }) => {
    await captureFirstPaint(page, 'F');
  });

  test('the default Celsius preference is used on first paint without a Fahrenheit frame', async ({ page }) => {
    await captureFirstPaint(page, 'C');
  });

  test('alerts and micro-climate use the selected unit', async ({ api, dashboard, page }) => {
    await api.forecast({
      ...CANONICAL_FORECAST,
      daily: { ...CANONICAL_FORECAST.daily, temperature_2m_max: [35, 19, 22] },
    });
    await dashboard.open();
    const heatAlert = page.getByTestId('alert-heat');
    await expect(heatAlert).toContainText('35°C');
    await expect(page.getByTestId('micro-row-temperature')).toContainText('20°C');

    await page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit }).click();
    await expect(heatAlert).toContainText('95°F');
    await expect(page.getByTestId('micro-row-temperature')).toContainText('69°F');
  });

  test('an invalid stored unit falls back to Celsius without crashing', async ({ dashboard, page }) => {
    await page.addInitScript(() => window.localStorage.setItem('daymark.unit', 'kelvin'));
    await dashboard.open();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('20°C');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.celsius })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.localStorage.getItem('daymark.unit'))).toBe('kelvin');
  });

  test('unavailable localStorage does not break the app and defaults to Celsius', async ({ dashboard, page }) => {
    await page.addInitScript(() => {
      Storage.prototype.getItem = () => {
        throw new Error('storage blocked');
      };
      Storage.prototype.setItem = () => {
        throw new Error('storage blocked');
      };
    });
    await dashboard.open();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('20°C');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.celsius })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit }).click();
    await expect(page.getByTestId('text-current-temperature')).toHaveText('69°F');
    await expect(page.getByRole('button', { name: UNIT_BUTTONS.en.fahrenheit })).toHaveAttribute('aria-pressed', 'true');
  });
});
