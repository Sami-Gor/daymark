import { expect, test } from '../support/fixtures';

/*
 * The in-app "Add home-screen widget" control is Android-only. These tests
 * load the production build with Capacitor's platform override so the same
 * bundle the device uses treats the page as Android, then tap the control
 * with a real pointer rather than calling the click handler.
 */

async function asAndroid(page: import('@playwright/test').Page, flag?: 'added' | 'dismissed') {
  await page.addInitScript((stored) => {
    (window as unknown as { CapacitorCustomPlatform?: { name: string } }).CapacitorCustomPlatform = {
      name: 'android',
    };
    if (stored) localStorage.setItem('daymark.widgetIntro', stored);
  }, flag ?? null);
}

async function probe(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const button = document.querySelector('[data-testid="button-add-widget"]') as HTMLElement | null;
    const shell = document.querySelector('.weather-app') as HTMLElement | null;
    if (!button) throw new Error('add-widget button is not in the document');
    const rect = button.getBoundingClientRect();
    const points = {
      center: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      left: { x: rect.left + 2, y: rect.top + rect.height / 2 },
      right: { x: rect.right - 2, y: rect.top + rect.height / 2 },
      top: { x: rect.left + rect.width / 2, y: rect.top + 1 },
      bottom: { x: rect.left + rect.width / 2, y: rect.bottom - 1 },
    };
    const hits = Object.fromEntries(Object.entries(points).map(([name, point]) => {
      const node = document.elementFromPoint(point.x, point.y);
      return [name, {
        x: point.x,
        y: point.y,
        tag: node?.tagName ?? null,
        testid: node?.getAttribute?.('data-testid') ?? null,
        className: node instanceof HTMLElement ? node.className : null,
      }];
    }));
    const shellRect = shell?.getBoundingClientRect();
    return {
      present: true,
      text: button.textContent,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      shell: shellRect ? { width: shellRect.width, height: shellRect.height, overflow: getComputedStyle(shell!).overflow } : null,
      clipped: shellRect ? rect.right > shellRect.right + 1 || rect.bottom > shellRect.bottom + 1 || rect.left < shellRect.left - 1 : null,
      hits,
    };
  });
}

test.describe('add home-screen widget opens the introduction', () => {
  test.use({
    hasTouch: true,
    viewport: { width: 393, height: 873 },
    deviceScaleFactor: 2.75,
  });

  test('a touch at the button centre opens the intro', async ({ page, dashboard }) => {
    await asAndroid(page);
    await dashboard.open();
    // First-run Android shows the intro on its own. Dismiss it, which records
    // the flag, then use the top-bar control.
    await page.getByTestId('widget-intro-dismiss').click();
    await expect(page.getByTestId('widget-intro')).toHaveCount(0);
    const before = await probe(page);
    expect(before.present, JSON.stringify(before)).toBe(true);
    const center = before.hits.center;
    await page.touchscreen.tap(center.x, center.y);
    await expect(page.getByTestId('widget-intro')).toBeVisible();
  });

  test('the control still opens the intro after the widget was added', async ({ page, dashboard }) => {
    await asAndroid(page, 'added');
    await dashboard.open();
    await expect(page.getByTestId('widget-intro')).toHaveCount(0);
    const before = await probe(page);
    const center = before.hits.center;
    await page.touchscreen.tap(center.x, center.y);
    await expect(page.getByTestId('widget-intro')).toBeVisible();
  });
});

test.describe('add widget at 360px', () => {
  test.use({
    hasTouch: true,
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 2,
  });

  test('centre and edges of the control hit the button', async ({ page, dashboard }) => {
    await asAndroid(page, 'added');
    await dashboard.open();
    const before = await probe(page);
    expect(before.present).toBe(true);
    for (const name of ['center', 'left', 'right', 'top', 'bottom'] as const) {
      expect(before.hits[name].testid, name).toBe('button-add-widget');
    }
    const center = before.hits.center;
    await page.mouse.click(center.x, center.y);
    await expect(page.getByTestId('widget-intro')).toBeVisible();
  });
});
