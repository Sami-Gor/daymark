import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';

import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';

import { DaymarkVoice } from '@/lib/daymark-voice';
import type { SpeechEngine } from '@/lib/speech-engine';
import { createSpeechLifecycle } from '@/lib/speech-lifecycle';
import { createSpeechRouter } from '@/lib/speech-router';
import { initialSpeechUiState, reduceSpeechUi } from '@/lib/speech-ui-state';

/*
 * Android narration hook.
 *
 * The web/PWA demo has no voice features. On Android, English narration uses
 * the bundled Kokoro engine; French and Spanish narration is deferred to
 * V2.5.1 and reports `french-spanish-unavailable` (localized) instead of
 * synthesising. There is intentionally no Android system-TTS or browser
 * fallback.
 *
 * Backgrounding the app cancels narration. Android can deliver several
 * lifecycle signals for one transition (appStateChange + pause, sometimes
 * repeated, plus the native onPause path), so every signal goes through
 * createSpeechLifecycle, which cancels at most once per utterance. A native
 * cancellation resolves speak() with a cancelled outcome and therefore shows
 * as "stopped", never as a normal finish.
 */
export function useDaymarkSpeech() {
  const androidNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const router = useMemo(
    () => androidNative
      ? createSpeechRouter(
          { isNativePlatform: true, platform: 'android' },
          {
            isAvailable: async () => {
              const availability = await DaymarkVoice.isAvailable();
              return {
                available: availability.available === true,
                reason: availability.reason,
              };
            },
            speak: async (text, lang, segments) => {
              return DaymarkVoice.speak({ text, lang, segments });
            },
            stop: async () => {
              await DaymarkVoice.stop();
            },
          },
        )
      : null,
    [androidNative],
  );

  const [ui, dispatch] = useReducer(reduceSpeechUi, initialSpeechUiState);
  const [engine, setEngine] = useState<SpeechEngine | null>(null);
  const [errorCode, setErrorCode] = useState('');

  const lifecycle = useMemo(
    () =>
      createSpeechLifecycle({
        stop: () => router?.stop(),
        onCancelled: () => dispatch({ type: 'stopped' }),
      }),
    [router],
  );

  // The native engine reports when synthesis actually starts, which moves the
  // UI out of the "Preparing voice…" state.
  useEffect(() => {
    if (!androidNative) return;
    let active = true;
    let handle: PluginListenerHandle | undefined;
    void DaymarkVoice.addListener('stateChanged', (event) => {
      if (event.state === 'speaking') dispatch({ type: 'audioStarted' });
    }).then((created) => {
      if (active) {
        handle = created;
      } else {
        void created.remove();
      }
    }).catch(() => {
      if (active) {
        setErrorCode('native-unavailable');
        dispatch({ type: 'failed' });
      }
    });
    return () => {
      active = false;
      void handle?.remove();
    };
  }, [androidNative]);

  // Unmounting must never leave native audio playing.
  useEffect(() => () => router?.stop(), [router]);

  // Narration must not continue when the Android app is backgrounded. Both
  // signals are registered because Android fires both on Home; the lifecycle
  // controller makes the duplicate harmless.
  useEffect(() => {
    if (!androidNative) return;
    let active = true;
    let stateHandle: PluginListenerHandle | undefined;
    let pauseHandle: PluginListenerHandle | undefined;
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (active) lifecycle.handleAppStateChange(isActive);
    }).then((created) => {
      if (active) stateHandle = created;
      else void created.remove();
    }).catch(() => undefined);
    void CapacitorApp.addListener('pause', () => {
      if (active) lifecycle.handleAppStateChange(false);
    }).then((created) => {
      if (active) pauseHandle = created;
      else void created.remove();
    }).catch(() => undefined);
    return () => {
      active = false;
      void stateHandle?.remove();
      void pauseHandle?.remove();
    };
  }, [androidNative, lifecycle]);

  const speak = useCallback(
    (text: string, lang?: string) => {
      const spoken = text?.trim();
      if (!router || !spoken) return false;
      setErrorCode('');
      lifecycle.begin();
      void router.speak(spoken, lang, {
        onEngine: (selection) => {
          setEngine(selection.engine);
          if (selection.engine === 'kokoro') {
            dispatch({ type: 'speakStarted', engine: 'kokoro' });
          }
        },
        onEnd: () => {
          lifecycle.complete();
          dispatch({ type: 'finished' });
        },
        onCancelled: () => {
          // Cancelled is not finished: return to idle without an announcement.
          lifecycle.complete();
          dispatch({ type: 'stopped' });
        },
        onError: (reason) => {
          lifecycle.complete();
          setErrorCode(reason ?? '');
          dispatch({ type: 'failed' });
        },
      }).catch(() => {
        lifecycle.complete();
        setErrorCode('native-failed');
        dispatch({ type: 'failed' });
      });
      return true;
    },
    [router, lifecycle],
  );

  const stop = useCallback(() => {
    setErrorCode('');
    if (lifecycle.isActive()) {
      lifecycle.cancel();
      return;
    }
    // Defensive: the native side may have cancelled first (audio focus loss,
    // onPause). Stopping an idle router is a no-op for native audio.
    router?.stop();
    dispatch({ type: 'stopped' });
  }, [router, lifecycle]);

  return {
    supported: router?.supported() ?? false,
    status: ui.status,
    error: ui.error,
    errorCode,
    isSpeaking: ui.status === 'speaking',
    isPreparing: ui.status === 'preparing',
    isActive: ui.status !== 'idle',
    speak,
    stop,
    engine,
  };
}
