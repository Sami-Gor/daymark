import { translate, type Locale } from './i18n';
import { normalizeRecognitionErrorCode } from './recognition-errors';

/**
 * Friendly, non-repeating copy for recognition failures, localized.
 *
 * Previously, an empty or failed decode shared the "no-speech" copy, so a
 * failure could not be told apart from silence.
 * They now have their own copy (and their own codes); the silence copy is
 * reserved for `no-speech`, where nothing was decoded at all.
 */
export function describeRecognitionError(error: string | null | undefined, locale: Locale = 'en'): string {
  switch (normalizeRecognitionErrorCode(error)) {
    case 'not-allowed':
    case 'service-not-allowed':
      return translate(locale, 'ask.error.blocked');
    case 'permission-denied':
      return translate(locale, 'ask.error.micDeniedAndroid');
    case 'permission-blocked':
      return translate(locale, 'ask.error.micBlockedAndroid');
    case 'no-speech':
      return translate(locale, 'ask.error.noSpeech');
    case 'empty-transcript':
      return translate(locale, 'ask.error.emptyTranscript');
    case 'model-rejected':
      return translate(locale, 'ask.error.modelRejected');
    case 'decode-failed':
      return translate(locale, 'ask.error.decodeFailed');
    case 'language-mismatch':
      return translate(locale, 'ask.error.languageMismatch');
    case 'audio-capture':
      return translate(locale, 'ask.error.audio');
    case 'network':
      return translate(locale, 'ask.error.network');
    case 'timeout':
      // A watchdog timeout is not silence: the bridge gave up before a
      // terminal native outcome, so do not reuse the "I didn't catch that" copy.
      return translate(locale, 'ask.error.timeout');
    case 'offline-unavailable':
    case 'api-unsupported':
    // The preparation reasons are permanent availability problems, not silent
    // or failed recognition. Route them to the offline copy, never to the
    // "try again" generic failure copy.
    case 'model-missing':
    case 'model-corrupt':
    case 'model-preparing':
    case 'runtime-unavailable':
      return translate(locale, 'ask.error.offlineUnavailable');
    case 'aborted':
      return translate(locale, 'ask.error.aborted');
    default:
      return translate(locale, 'ask.error.unknown');
  }
}
/** Friendly, stable copy for narration failures, localized. */
export function describeNarrationError(error: string | null | undefined, locale: Locale = 'en'): string {
  switch (error) {
    case 'unsupported-language':
      return translate(locale, 'voice.error.unsupportedLanguage');
    case 'french-spanish-unavailable':
      return translate(locale, 'voice.error.frenchSpanishUnavailable');
    case 'native-unavailable':
      return translate(locale, 'voice.error.nativeUnavailable');
    case 'model-init-failed':
      return translate(locale, 'voice.error.modelUnavailable');
    case 'voice-asset-invalid':
      return translate(locale, 'voice.error.assetUnavailable');
    case 'synthesis-failed':
      return translate(locale, 'voice.error.synthesisFailed');
    case 'playback-failed':
      return translate(locale, 'voice.error.playbackFailed');
    case 'offline-voice-unavailable':
      return translate(locale, 'voice.error.offlineUnavailable');
    default:
      return translate(locale, 'voice.error.unavailable');
  }
}
