import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOCALE_STORAGE_KEY } from './i18n';
import { PLACE_STORAGE_KEY } from './place-preference';
import { UNIT_STORAGE_KEY } from './unit-preference';

/*
 * Regression guard for the persisted-storage surface.
 *
 * The web/PWA is allowed exactly three app-controlled localStorage keys, all
 * non-sensitive display preferences owned by dedicated modules:
 *   - `daymark.locale` (language) — lib/i18n.ts
 *   - `daymark.unit`   ('C' | 'F') — lib/unit-preference.ts
 *   - `daymark.place`  (the city the user picked by search or voice, as a name
 *     plus coordinates) — lib/place-preference.ts
 * `daymark.place` exists because a cold start — including the one a tap on the
 * home-screen widget causes — used to reset the app to the default city. It
 * holds the place identity needed to ask for that forecast again and nothing
 * else: no query text, no transcript, no weather payload, and no coordinates
 * taken from the device location.
 * Location, search queries, transcripts, weather payloads and alert data must
 * never be persisted in web storage. The Android home-screen widget keeps one
 * native snapshot of the latest forecast the app already loaded; that store is
 * SharedPreferences written by WidgetSync, not localStorage, and it is covered
 * by src/lib/widget-snapshot.test.ts. The Android voice module separately keeps
 * one private app-state boolean (`microphone-requested`) in SharedPreferences
 * named `daymark.permissions`.
 *
 * The service worker intentionally uses Cache Storage for static app-shell
 * assets; that is PWA asset caching, not user-state persistence, and is only
 * checked for the absence of user-state storage APIs here.
 */
const APPROVED_LOCALE_KEY = 'daymark.locale';
const APPROVED_UNIT_KEY = 'daymark.unit';
const APPROVED_PLACE_KEY = 'daymark.place';
const ANDROID_PERMISSION_PREFS = 'daymark.permissions';
const ANDROID_PERMISSION_KEY = 'microphone-requested';
const USER_STATE_APIS = ['sessionStorage', 'indexedDB', 'document.cookie', 'navigator.storage'];
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function collectFiles(directory: string, out: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) collectFiles(full, out);
    else out.push(full);
  }
  return out;
}

function productionSourceFiles(): string[] {
  return collectFiles(path.join(projectRoot, 'src'))
    .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\./.test(file));
}

function relative(file: string): string {
  return path.relative(projectRoot, file).split(path.sep).join('/');
}

describe('persisted storage surface', () => {
  it('approves only the locale, temperature-unit and place preferences as app-controlled localStorage keys', () => {
    expect(LOCALE_STORAGE_KEY).toBe(APPROVED_LOCALE_KEY);
    expect(UNIT_STORAGE_KEY).toBe(APPROVED_UNIT_KEY);
    expect(PLACE_STORAGE_KEY).toBe(APPROVED_PLACE_KEY);
    const owners = productionSourceFiles()
      .filter((file) => readFileSync(file, 'utf8').includes('localStorage'))
      .map(relative)
      .sort();
    // Exactly four reviewed owners: a new module touching localStorage must
    // fail this test and be added here deliberately.
    expect(owners).toEqual([
      'src/lib/i18n.ts',
      'src/lib/place-preference.ts',
      'src/lib/unit-preference.ts',
      'src/lib/widget-intro.ts',
    ]);
    const keyConstantByOwner: Record<string, string> = {
      'src/lib/i18n.ts': 'LOCALE_STORAGE_KEY',
      'src/lib/place-preference.ts': 'PLACE_STORAGE_KEY',
      'src/lib/unit-preference.ts': 'UNIT_STORAGE_KEY',
      'src/lib/widget-intro.ts': 'WIDGET_INTRO_KEY',
    };
    for (const file of owners) {
      const source = readFileSync(path.join(projectRoot, file), 'utf8');
      // No raw literal keys — the approved constant must be used.
      expect(source).not.toMatch(/localStorage\.\w+\(\s*['"]/);
      expect(source).toContain(keyConstantByOwner[file]);
    }
  });

  it('does not introduce sessionStorage, IndexedDB, cookies or storage APIs in production source', () => {
    for (const file of productionSourceFiles()) {
      const source = readFileSync(file, 'utf8');
      for (const api of USER_STATE_APIS) {
        expect(source.includes(api), `${relative(file)} must not use ${api}`).toBe(false);
      }
    }
  });

  it('keeps the Android permission prompt flag to the one documented private preference', () => {
    const voiceSource = readFileSync(
      path.join(projectRoot, 'android/daymark-voice/src/main/java/io/github/sami_gor/daymark/voice/ParakeetSpeechRecognitionPlugin.java'),
      'utf8',
    );
    expect(voiceSource).toContain(`PERMISSION_PREFS = "${ANDROID_PERMISSION_PREFS}"`);
    expect(voiceSource).toContain(`MIC_REQUESTED_KEY = "${ANDROID_PERMISSION_KEY}"`);
    expect(voiceSource).toContain('SharedPreferences');
  });

  it('keeps the service worker on static asset caching without user-state storage APIs', () => {
    const serviceWorker = readFileSync(path.join(projectRoot, 'public/sw.js'), 'utf8');
    expect(serviceWorker).toMatch(/caches\.open\(CACHE_NAME\)/);
    for (const api of ['localStorage', ...USER_STATE_APIS]) {
      expect(serviceWorker.includes(api), `public/sw.js must not use ${api}`).toBe(false);
    }
  });
});
