import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Mic, Square } from 'lucide-react';
import { useSpeechRecognition } from '@/hooks/use-speech-recognition';
import { useLocale } from '@/hooks/use-locale';
import {
  getCombinedIntentResponse,
  getIntentResponse,
  normalizeTranscript,
  resolveIntentTranscripts,
  resolveWeekdayFromTranscript,
} from '@/lib/weather-intents';
import { resolveSpokenWeather } from '@/lib/spoken-weather';
import { SPEECH_LANGS, TTS_LANGS } from '@/lib/i18n';
import type { Place, Unit, WeatherPayload } from '@/lib/weather';

type Exchange = { question: string; answer: string };

/*
 * "Ask Daymark" microphone control (localized).
 *
 * Pipeline: recognition adapter (Parakeet on Android, browser elsewhere) ->
 * normalized transcript -> deterministic intent resolver ->
 * getIntentResponse(...) -> visible answer (and optional spoken reply through
 * the shared playback controller).
 *
 * Only the latest exchange is kept in state — no history, no storage, no logs.
 */
export function AskDaymark({ weather, place, unit, narrationActive, speak, stopSpeech }: {
  weather: WeatherPayload;
  place: Place;
  unit: Unit;
  narrationActive: boolean;
  speak: (text: string, lang?: string) => boolean;
  stopSpeech: () => void;
}) {
  const { locale, t } = useLocale();
  const recognition = useSpeechRecognition();
  const [exchange, setExchange] = useState<Exchange | null>(null);
  // The reply and the narration locale of the session that produced it, so a
  // language change while listening cannot narrate the answer in a voice for
  // a different language.
  const pendingSpoken = useRef<{ text: string; lang: string } | null>(null);

  // Narration and microphone capture must never run together; the opposite
  // direction (listening stops playback) is handled in the ask handler.
  useEffect(() => {
    if (narrationActive && recognition.isListening) recognition.stop();
  }, [narrationActive, recognition.isListening, recognition.stop]);

  // Speak the answer only after recognition has fully stopped, so the
  // microphone never picks up Daymark's own reply.
  useEffect(() => {
    if (recognition.isListening) return;
    const pending = pendingSpoken.current;
    if (!pending?.text) return;
    pendingSpoken.current = null;
    speak(pending.text, pending.lang);
  }, [recognition.isListening, speak]);

  if (!recognition.supportResolved) return null;
  if (!recognition.supported) {
    if (!(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android')) return null;
    return (
      <p className="ask-error" role="status" data-testid="ask-unavailable">
        {t('ask.error.offlineUnavailable')}
      </p>
    );
  }

  /*
   * Resolve an explicitly spoken place before answering. The geocoder is the
   * existing Open-Meteo search service, and an unresolved name is reported to
   * the user rather than silently falling back to the currently displayed
   * place (which is London on a cold start).
   */
  const answerTranscript = async (transcript: string) => {
    const question = normalizeTranscript(transcript);
    const intents = resolveIntentTranscripts(question);
    if (!intents.length) {
      setExchange({ question, answer: t('ask.unknown') });
      return;
    }

    let responseWeather = weather;
    let locationName = place.name;
    const spokenWeather = await resolveSpokenWeather(question, locale);
    if (spokenWeather) {
      if (spokenWeather.kind === 'not-found') {
        const answer = t('ask.placeNotFound', { place: spokenWeather.requestedName });
        setExchange({ question, answer });
        pendingSpoken.current = { text: answer, lang: TTS_LANGS[locale] };
        return;
      }
      if (spokenWeather.kind === 'unavailable') {
        const answer = t('ask.placeUnavailable', { place: spokenWeather.requestedName || t('ask.placeSearchUnavailable') });
        setExchange({ question, answer });
        pendingSpoken.current = { text: answer, lang: TTS_LANGS[locale] };
        return;
      }
      responseWeather = spokenWeather.weather;
      locationName = spokenWeather.locationName;
    }

    const context = {
      locationName,
      unit,
      locale,
      weekday: resolveWeekdayFromTranscript(question),
    };
    const response = intents.length > 1
      ? getCombinedIntentResponse(intents, responseWeather, context)
      : getIntentResponse(intents[0], responseWeather, context);
    setExchange({ question, answer: response.spokenText });
    pendingSpoken.current = { text: response.spokenText, lang: TTS_LANGS[locale] };
  };

  const ask = () => {
    stopSpeech(); // never compete with the "Hear today" playback
    setExchange(null);
    pendingSpoken.current = null;
    // The session's language is fixed when the user taps: recognition, the
    // answer text and the narration voice all use it.
    const sessionLocale = locale;
    recognition.start({
      lang: SPEECH_LANGS[locale],
      locale,
      onTranscript: (transcript) => { void answerTranscript(transcript); },
    });
  };

  const listening = recognition.isListening;

  return (
    <>
      <button
        type="button"
        className="local-button ask-button"
        onClick={listening ? recognition.stop : ask}
        aria-label={listening ? t('ask.ariaStop') : t('ask.ariaStart')}
        aria-pressed={listening}
        data-testid="button-ask-daymark"
      >
        {listening ? <Square size={11} /> : <Mic size={13} />}
        {listening ? t('ask.stop') : t('ask.button')}
      </button>
      <p className="ask-privacy" data-testid="ask-privacy">{Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' ? t('ask.privacyNoteAndroid') : t('ask.privacyNote')}</p>
      <span className="sr-only" role="status" aria-live="polite">
        {listening ? t('ask.srListening') : ''}
      </span>
      {(listening || recognition.error || exchange) && (
        <div className="ask-panel" data-testid="ask-panel" aria-live="polite">
          {listening && <p className="ask-status" data-testid="ask-status">{t('ask.listening')}</p>}
          {/* The error kind/code make the failure explicit in the DOM too: a
              decode refusal or an empty decode is a failure, not silence. */}
          {recognition.error && (
            <p
              className="ask-error"
              data-testid="ask-error"
              data-error-code={recognition.errorCode}
              data-error-kind={recognition.errorKind}
            >
              {recognition.error}
            </p>
          )}
          {exchange && !recognition.error && (
            <>
              <p className="ask-question" data-testid="ask-question">{t('ask.youAsked')} “{exchange.question}”</p>
              <p className="ask-answer" data-testid="ask-answer">{t('ask.daymark')} “{exchange.answer}”</p>
            </>
          )}
        </div>
      )}
    </>
  );
}
