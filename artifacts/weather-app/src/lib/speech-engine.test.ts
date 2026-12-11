import { describe, expect, it } from 'vitest';

import { isEnglish, isSupportedSpeechLocale, selectSpeechEngine } from './speech-engine';

const android = { isNativePlatform: true, platform: 'android' };

describe('selectSpeechEngine', () => {
  it('routes English to local Kokoro and defers French/Spanish to V2.5.1', () => {
    // OD-3: V2.5.0 is English-only narration. The French/Spanish branch is the
    // exact inverse of the V2.5.1 expectation, so flipping the shared flag
    // cannot pass silently.
    expect(selectSpeechEngine({ ...android, lang: 'en-GB', nativeAvailable: true }))
      .toEqual({ engine: 'kokoro', reason: 'native-english' });
    for (const lang of ['fr-FR', 'es-ES', 'es-419']) {
      expect(selectSpeechEngine({ ...android, lang, nativeAvailable: true }))
        .toEqual({ engine: 'unavailable', reason: 'french-spanish-unavailable' });
    }
  });

  it('returns unavailable, never browser/system speech, when native Kokoro is unavailable', () => {
    expect(selectSpeechEngine({ ...android, lang: 'en-GB', nativeAvailable: false }))
      .toEqual({ engine: 'unavailable', reason: 'native-unavailable' });
    expect(selectSpeechEngine({ ...android, lang: 'fr-FR', nativeAvailable: false, nativeReason: 'voice-asset-invalid' }))
      .toEqual({ engine: 'unavailable', reason: 'french-spanish-unavailable' });
  });

  it('rejects unsupported languages explicitly', () => {
    expect(selectSpeechEngine({ ...android, lang: 'de-DE', nativeAvailable: true }))
      .toEqual({ engine: 'unavailable', reason: 'unsupported-language' });
  });

  it('has no web or iOS narration path', () => {
    expect(selectSpeechEngine({ isNativePlatform: false, platform: 'web', lang: 'en-GB', nativeAvailable: true }))
      .toEqual({ engine: 'unavailable', reason: 'not-android' });
    expect(selectSpeechEngine({ isNativePlatform: true, platform: 'ios', lang: 'en-GB', nativeAvailable: true }))
      .toEqual({ engine: 'unavailable', reason: 'not-android' });
  });

  it('handles supported and unsupported locale helpers', () => {
    expect(isEnglish(undefined)).toBe(false);
    expect(isEnglish('de-DE')).toBe(false);
    expect(isEnglish('EN-us')).toBe(true);
    expect(isSupportedSpeechLocale('fr-CA')).toBe(true);
    expect(isSupportedSpeechLocale('es-419')).toBe(true);
    expect(isSupportedSpeechLocale('it-IT')).toBe(false);
  });
});