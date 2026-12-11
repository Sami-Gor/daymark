import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WIDGET_INTRO_KEY,
  classifyPinResult,
  classifyPinReturn,
  introDecision,
  readWidgetIntroFlag,
  writeWidgetIntroFlag,
} from './widget-intro';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

afterEach(() => vi.unstubAllGlobals());

describe('widget intro eligibility', () => {
  it('shows only on Android after a forecast when no widget is placed', () => {
    expect(introDecision({ isAndroid: true, weatherReady: true, flag: null, widgetsPlaced: false })).toBe('show');
    expect(introDecision({ isAndroid: false, weatherReady: true, flag: null, widgetsPlaced: false })).toBe('skip');
    expect(introDecision({ isAndroid: true, weatherReady: false, flag: null, widgetsPlaced: false })).toBe('skip');
    expect(introDecision({ isAndroid: true, weatherReady: true, flag: 'dismissed', widgetsPlaced: false })).toBe('skip');
    expect(introDecision({ isAndroid: true, weatherReady: true, flag: 'added', widgetsPlaced: false })).toBe('skip');
    expect(introDecision({ isAndroid: true, weatherReady: true, flag: null, widgetsPlaced: true })).toBe('record-added');
  });

  it('stores only dismissed or added', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    });
    expect(WIDGET_INTRO_KEY).toBe('daymark.widgetIntro');
    writeWidgetIntroFlag('dismissed');
    expect(readWidgetIntroFlag()).toBe('dismissed');
    store.set(WIDGET_INTRO_KEY, 'later');
    expect(readWidgetIntroFlag()).toBeNull();
  });
});

describe('pin results', () => {
  it('does not treat a submitted request as installed', () => {
    expect(classifyPinResult({ status: 'pending' })).toBe('wait');
    expect(classifyPinResult({ status: 'unsupported' })).toBe('manual');
    expect(classifyPinResult({ status: 'rejected' })).toBe('retry');
    expect(classifyPinResult({ status: 'pinned', appWidgetId: 0 })).toBe('retry');
    expect(classifyPinResult({ status: 'pinned', appWidgetId: 4 })).toBe('installed');
    expect(classifyPinReturn({ callback: 'retry', placedBefore: true, placedNow: true })).toBe('retry');
    expect(classifyPinReturn({ callback: 'retry', placedBefore: false, placedNow: true })).toBe('installed');
  });

  it('does not ask the intro for location or a new forecast', () => {
    for (const relative of ['src/components/weather/WidgetIntro.tsx', 'src/lib/widget-intro.ts', 'src/lib/widget-sync.ts']) {
      const source = readFileSync(path.join(root, relative), 'utf8');
      expect(source).not.toMatch(/\bfetch\s*\(/);
      expect(source).not.toMatch(/geolocation|fetchWeather/);
    }
    expect(readFileSync(path.join(root, 'src/lib/widget-sync.ts'), 'utf8')).not.toMatch(/localStorage/);
    const manifest = readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    const permissions = [...manifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map((match) => match[1]);
    expect(permissions).toEqual([
      'android.permission.INTERNET',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.RECORD_AUDIO',
      'android.permission.MODIFY_AUDIO_SETTINGS',
    ]);
  });
});
