/*
 * Pure engine-selection rules for Daymark narration.
 *
 * V2.5.0 narration is Android-only, offline and English-only (owner decision
 * OD-3):
 * - English uses the bundled Kokoro engine and the existing bm_fable path.
 * - French (ff_siwis) and Spanish (em_alex) voices and phonemisation are
 *   deferred to V2.5.1. In 2.5.0 the selector returns `unavailable` with
 *   `french-spanish-unavailable`, and the UI shows the localized deferral
 *   copy instead of attempting synthesis with a voice that is not packaged.
 * - The web/PWA demo has no narration or speech-synthesis path.
 *
 * The engine is Kokoro (Apache-2.0), not Piper. French and Spanish G2P is the
 * MIT-licensed piper-plus-g2p compiled into the same native library; no
 * espeak-ng/GPL phonemiser is used for those locales.
 *
 * Returning `unavailable` is intentional: callers must surface an explicit
 * message rather than falling back to browser speech or Android system TTS.
 * The native plugin still fails closed if a voice asset is missing or invalid.
 */

/**
 * V2.5.0 ships English narration only. This constant mirrors
 * `MULTILINGUAL_NARRATION = false` in
 * `android/daymark-voice/build.gradle`; both flip together in V2.5.1, and
 * `speech-engine.test.ts` plus the native `NarrationVoicePolicyTest` pin the
 * pair so they cannot drift apart silently.
 */
export const MULTILINGUAL_NARRATION = false;

export type SpeechEngine = 'kokoro' | 'unavailable';
export type SpeechLocale = 'en' | 'fr' | 'es';

export type SpeechSelectionInputs = {
  isNativePlatform: boolean;
  platform: string;
  lang?: string;
  nativeAvailable: boolean;
  nativeReason?: string;
  /** Effective Android application ID, when known. */
  applicationId?: string;
};

export type SpeechSelection = {
  engine: SpeechEngine;
  reason: string;
};

export function speechLocale(lang?: string): SpeechLocale | null {
  const base = (lang ?? '').trim().toLowerCase().split(/[-_]/)[0];
  return base === 'en' || base === 'fr' || base === 'es' ? base : null;
}

export function isEnglish(lang?: string): boolean {
  return speechLocale(lang) === 'en';
}

export function isSupportedSpeechLocale(lang?: string): boolean {
  return speechLocale(lang) !== null;
}

export function selectSpeechEngine({
  isNativePlatform,
  platform,
  lang,
  nativeAvailable,
  nativeReason,
  applicationId,
}: SpeechSelectionInputs): SpeechSelection {
  if (!isNativePlatform || platform !== 'android') {
    return { engine: 'unavailable', reason: 'not-android' };
  }
  const locale = speechLocale(lang);
  if (!locale) {
    return { engine: 'unavailable', reason: 'unsupported-language' };
  }
  if (!MULTILINGUAL_NARRATION && locale !== 'en') {
    // Deferred voice packs: fail before the native call so the user gets the
    // localized deferral message, not a generic synthesis error.
    return { engine: 'unavailable', reason: 'french-spanish-unavailable' };
  }
  // All three selected interface locales are production-supported on Android.
  if (!nativeAvailable) {
    return { engine: 'unavailable', reason: nativeReason || 'native-unavailable' };
  }
  const label = locale === 'en' ? 'english' : locale === 'fr' ? 'french' : 'spanish';
  return { engine: 'kokoro', reason: `native-${label}` };
}
