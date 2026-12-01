import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';

import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';

import { DaymarkVoice } from '@/lib/daymark-voice';
import type { SpeechEngine } from '@/lib/speech-engine';
import { createSpeechRouter } from '@/lib/speech-router';
import { initialSpeechUiState, reduceSpeechUi } from '@/lib/speech-ui-state';

/*
 * Android narration hook.
 *
 * The web/PWA demo has no voice features. On Android, English, French and
 * Spanish narration use the bundled Kokoro engine with locale-specific
 * phonemisation and voices. There is intentionally no Android system-TTS or
 * browser fallback.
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
              await DaymarkVoice.speak({ text, lang, segments });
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

  useEffect(() => () => router?.stop(), [router]);

  // Narration must not continue when the Android app is backgrounded.
  useEffect(() => {
    if (!androidNative) return;
    let active = true;
    let handle: PluginListenerHandle | undefined;
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) {
        router?.stop();
        dispatch({ type: 'stopped' });
      }
    }).then((created) => {
      if (active) handle = created;
      else void created.remove();
    }).catch(() => undefined);
    return () => {
      active = false;
      void handle?.remove();
    };
  }, [androidNative, router]);

  const speak = useCallback(
    (text: string, lang?: string) => {
      const spoken = text?.trim();
      if (!router || !spoken) return false;
      setErrorCode('');
      void router.speak(spoken, lang, {
        onEngine: (selection) => {
          setEngine(selection.engine);
          if (selection.engine === 'kokoro') {
            dispatch({ type: 'speakStarted', engine: 'kokoro' });
          }
        },
        onEnd: () => dispatch({ type: 'finished' }),
        onError: (reason) => {
          setErrorCode(reason ?? '');
          dispatch({ type: 'failed' });
        },
      });
      return true;
    },
    [router],
  );

  const stop = useCallback(() => {
    router?.stop();
    setErrorCode('');
    dispatch({ type: 'stopped' });
  }, [router]);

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
