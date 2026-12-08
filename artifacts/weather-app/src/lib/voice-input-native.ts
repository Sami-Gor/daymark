import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { classifyNativeStartFailure, normalizeRecognitionErrorCode } from './recognition-errors';
import { resolveLocale, SPEECH_LANGS } from './i18n';

export type OnDeviceRecognitionHandlers = {
  onStart?: () => void;
  /**
   * The terminal transcript and the recognition locale it was captured for
   * (en-GB, fr-FR or es-ES). The locale is the one this session requested,
   * confirmed by the native result when the plugin reports it.
   */
  onResult?: (transcript: string, lang: string) => void;
  onError?: (code: string) => void;
  onEnd?: () => void;
  /**
   * Optional, additive: the native capture hit the 30 s cap, so the utterance
   * was truncated. The cap is unchanged; a UI may use this to tell the user
   * that the end of a long question could have been missed.
   */
  onCaptureLimit?: () => void;
};

/** `lang` is additive: the native session's canonical recognition locale. */
type NativeResult = { sessionId: number; transcript: string; lang?: string };

/**
 * The recognition locale for a requested tag: one of the supported
 * SPEECH_LANGS (en-GB, fr-FR, es-ES). A missing or unsupported tag falls back
 * to English, exactly like the interface locale does.
 */
export function toRecognitionLang(lang?: string | null): string {
  return SPEECH_LANGS[resolveLocale(lang ?? '')];
}
/**
 * A terminal native error.
 *
 * `code` is the stable code from the Android plugin; `stage` is additive
 * structured metadata (this change) and is not required for older plugins.
 * The web layer derives its own stage from the code, so this field is
 * accepted but never trusted for classification.
 */
type NativeError = { sessionId: number; code: string; stage?: string };
type NativeEnd = { sessionId: number };
type NativeLifecycle = { sessionId: number };
/**
 * captureEnd additionally reports how long the microphone was live and whether
 * the 30 s cap truncated the utterance. `reachedLimit` is additive: an older
 * native plugin omits it and is treated as a complete capture.
 */
type NativeCaptureEnd = { sessionId: number; capturedMs?: number; reachedLimit?: boolean };

interface ParakeetSpeechRecognitionPlugin {
  isAvailable(): Promise<{ available: boolean; reason?: string }>;
  start(options: { sessionId: number; lang: string }): Promise<void>;
  cancel(options: { sessionId: number }): Promise<void>;
  addListener(eventName: 'result', listenerFunc: (event: NativeResult) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'error', listenerFunc: (event: NativeError) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'end', listenerFunc: (event: NativeEnd) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'started', listenerFunc: (event: NativeLifecycle) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'captureEnd', listenerFunc: (event: NativeCaptureEnd) => void): Promise<PluginListenerHandle>;
}

/**
 * The Android voice path runs Parakeet TDT 0.6B v3 (int8) through sherpa-onnx,
 * entirely on the device. There is no Android `SpeechRecognizer` behind this
 * plugin and no remote recogniser: if the model is missing or recognition
 * fails, the session fails with an explicit error.
 */
const NativeRecognizer = registerPlugin<ParakeetSpeechRecognitionPlugin>('ParakeetSpeechRecognition');
// The native side owns the 30 s capture cap. These watchdogs are backstops
// anchored to actual native phases, not to the click or the permission prompt.
const CAPTURE_WATCHDOG_MS = 32_000;
/**
 * Decode budget floor for short utterances. The native `captureEnd` reports
 * how long the microphone was actually live, and the watchdog scales with it:
 * decoding a full 30 s utterance is judged against 15 s + 30 s, not against
 * the floor meant for a short answer.
 */
const DECODE_WATCHDOG_MS = 15_000;
/** How often the plugin is asked whether the model has become usable. */
const MODEL_PREPARATION_POLL_MS = 500;
/** How long the first run waits for the model to be materialised and loaded. */
const MODEL_PREPARATION_WAIT_MS = 30_000;
/** Reasons that will not change by waiting, so there is no point in polling. */
const PERMANENT_UNAVAILABLE_REASONS = new Set(['model-missing', 'model-corrupt', 'runtime-unavailable']);

export type ParakeetRecognitionController = {
  readonly supported: boolean;
  /**
   * True when the last preparation wait timed out but the model may still
   * become usable (a cold first run can outlive the 30 s wait). Call
   * `initialize()` again to retry; permanent reasons never set this.
   */
  readonly retryable: boolean;
  initialize: () => Promise<boolean>;
  start: (handlers: OnDeviceRecognitionHandlers, lang?: string) => boolean;
  stop: () => void;
  dispose: () => void;
  isListening: () => boolean;
};

export function createParakeetRecognitionController(): ParakeetRecognitionController {
  let supported = false;
  let initialized = false;
  let disposed = false;
  let sessionSequence = 0;
  let activeSessionId: number | null = null;
  let activeHandlers: OnDeviceRecognitionHandlers | null = null;
  let activeLang = SPEECH_LANGS.en;
  let recognitionTimeout: ReturnType<typeof setTimeout> | null = null;
  const listeners: PluginListenerHandle[] = [];

  const clearRecognitionTimeout = () => {
    if (recognitionTimeout !== null) {
      clearTimeout(recognitionTimeout);
      recognitionTimeout = null;
    }
  };

  const detachSession = (sessionId: number) => {
    if (activeSessionId !== sessionId) return null;
    const handlers = activeHandlers;
    activeSessionId = null;
    activeHandlers = null;
    clearRecognitionTimeout();
    return handlers;
  };

  const handlesEvent = (sessionId: number) => !disposed && activeSessionId === sessionId;

  let listenersRegistered = false;
  let retryable = false;

  const initialize = async () => {
    if (initialized) return supported;
    initialized = true;
    retryable = false;
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
      return false;
    }

    try {
      // Retries after a preparation timeout must not register a second set of
      // native listeners; the first successful registration is reused.
      if (!listenersRegistered) {
        const registered = await Promise.all([
          NativeRecognizer.addListener('result', (event) => {
            if (!handlesEvent(event.sessionId)) return;
            const handlers = activeHandlers;
            const requested = activeLang;
            const reported = typeof event.lang === 'string' && event.lang.trim() ? event.lang.trim() : requested;
            if (reported !== requested) {
              // The native session was not captured for the locale this
              // session asked for: never answer it in the wrong language.
              const mismatched = detachSession(event.sessionId);
              mismatched?.onError?.('language-mismatch');
              return;
            }
            if (event.transcript) handlers?.onResult?.(event.transcript, requested);
            const finished = detachSession(event.sessionId);
            finished?.onEnd?.();
          }),
          NativeRecognizer.addListener('error', (event) => {
            if (!handlesEvent(event.sessionId)) return;
            const handlers = detachSession(event.sessionId);
            // keep the code stable and never collapse a refusal or an empty
            // decode into an empty string (which the UI would read as silence).
            handlers?.onError?.(normalizeRecognitionErrorCode(event.code));
          }),
          NativeRecognizer.addListener('end', (event) => {
            if (!handlesEvent(event.sessionId)) return;
            const handlers = detachSession(event.sessionId);
            handlers?.onEnd?.();
          }),
          NativeRecognizer.addListener('started', (event) => {
            if (!handlesEvent(event.sessionId)) return;
            const handlers = activeHandlers;
            handlers?.onStart?.();
            recognitionTimeout = setTimeout(() => {
              if (!handlesEvent(event.sessionId)) return;
              void NativeRecognizer.cancel({ sessionId: event.sessionId }).catch(() => undefined);
              const timedOut = detachSession(event.sessionId);
              timedOut?.onError?.('timeout');
            }, CAPTURE_WATCHDOG_MS);
          }),
          NativeRecognizer.addListener('captureEnd', (event) => {
            if (!handlesEvent(event.sessionId)) return;
            clearRecognitionTimeout();
            if (event.reachedLimit) activeHandlers?.onCaptureLimit?.();
            // Scale the decode budget with what was actually captured: the 15 s
            // floor covers short utterances, and longer audio gets more room
            // instead of being timed out mid-decode.
            const capturedMs = Math.max(0, Number(event.capturedMs) || 0);
            recognitionTimeout = setTimeout(() => {
              if (!handlesEvent(event.sessionId)) return;
              void NativeRecognizer.cancel({ sessionId: event.sessionId }).catch(() => undefined);
              const timedOut = detachSession(event.sessionId);
              timedOut?.onError?.('timeout');
            }, DECODE_WATCHDOG_MS + capturedMs);
          }),
        ]);
        listeners.push(...registered);
        listenersRegistered = true;
      }

      const preparation = await waitForModel();
      supported = preparation.available;
      retryable = preparation.retryable;
      if (!supported && retryable) {
        // A cold first run can still be hashing and copying the model after the
        // bounded wait. Keep the controller retryable instead of reporting a
        // permanent unavailability for its lifetime.
        initialized = false;
      }
    } catch {
      supported = false;
    }
    return supported;
  };

  /**
   * Waits for the model to become usable.
   *
   * The model is materialised and the recogniser built the first time the app
   * runs, which takes longer than a single call. The native side reports
   * `model-preparing` while that is happening and a permanent reason such as
   * `model-missing` when waiting cannot help, so this only waits when waiting
   * can actually help.
   */
  const waitForModel = async (): Promise<{ available: boolean; retryable: boolean }> => {
    const deadline = Date.now() + MODEL_PREPARATION_WAIT_MS;
    for (;;) {
      const result = await NativeRecognizer.isAvailable();
      if (result.available === true) return { available: true, retryable: false };
      const reason = result.reason ?? '';
      const canWait = reason !== '' && !PERMANENT_UNAVAILABLE_REASONS.has(reason);
      if (!canWait) return { available: false, retryable: false };
      // The wait itself ran out: preparation may still finish, so the next
      // initialize() may succeed. This is the only retryable outcome.
      if (Date.now() >= deadline) return { available: false, retryable: true };
      await new Promise((resolve) => setTimeout(resolve, MODEL_PREPARATION_POLL_MS));
    }
  };

  return {
    get supported() {
      return supported;
    },
    get retryable() {
      return retryable;
    },
    initialize,
    start(handlers, lang) {
      if (!initialized || !supported || disposed) {
        handlers.onError?.('offline-unavailable');
        return false;
      }

      if (activeSessionId !== null) {
        const previous = activeSessionId;
        activeSessionId = null;
        activeHandlers = null;
        clearRecognitionTimeout();
        void NativeRecognizer.cancel({ sessionId: previous }).catch(() => undefined);
      }

      const sessionId = ++sessionSequence;
      activeSessionId = sessionId;
      activeHandlers = handlers;
      activeLang = toRecognitionLang(lang?.trim());
      // No timer yet: the native plugin may be waiting for the user to answer
      // the permission prompt. The capture watchdog starts on the native
      // `started` event and the decode watchdog starts on `captureEnd`.
      void NativeRecognizer.start({ sessionId, lang: activeLang }).catch((error: unknown) => {
        if (!handlesEvent(sessionId)) return;
        const finished = detachSession(sessionId);
        const message = error instanceof Error ? error.message : String(error ?? '');
        // Same mapping, extracted to a pure module so the bridge and the app
        // share one tested code vocabulary.
        finished?.onError?.(classifyNativeStartFailure(message));
      });
      return true;
    },
    stop() {
      if (activeSessionId === null) return;
      const sessionId = activeSessionId;
      activeSessionId = null;
      activeHandlers = null;
      clearRecognitionTimeout();
      void NativeRecognizer.cancel({ sessionId }).catch(() => undefined);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (activeSessionId !== null) {
        const sessionId = activeSessionId;
        activeSessionId = null;
        activeHandlers = null;
        clearRecognitionTimeout();
        void NativeRecognizer.cancel({ sessionId }).catch(() => undefined);
      }
      for (const listener of listeners.splice(0)) {
        void listener.remove();
      }
    },
    isListening() {
      return activeSessionId !== null;
    },
  };
}
