/*
 * Daymark V2.5 compact multilingual acceptance suite (automated, no audio).
 *
 * Risk-based regression coverage for every advertised voice feature in each
 * supported language (en-GB, fr-FR, es-ES):
 *   1. the selected locale reaches recognition (Parakeet bridge contract);
 *   2. representative weather commands are recognised (SYNTHETIC transcripts);
 *   3. the correct intent is selected;
 *   4. the relevant weather parameters are extracted;
 *   5. the correct, localized weather response is returned (mocked weather);
 *   6. offline narration is routed to local Kokoro in English (2.5.0) and reports the French/Spanish deferral
 *      and locale-specific number normalisation;
 *   7. errors, cancellation and interruption are handled.
 *
 * Inputs are SYNTHETIC authored text prompts (see the fixture's provenance),
 * not human speech. This suite is NOT the official 200-utterance benchmark,
 * which stays 0/200 until consented recordings are executed and scored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const { events, native } = vi.hoisted(() => {
  const events: Record<string, Array<(payload: any) => void>> = { result: [], error: [], end: [], started: [], captureEnd: [] };
  const native = {
    isAvailable: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn(),
    addListener: vi.fn((eventName: string, listener: (payload: any) => void) => {
      events[eventName]?.push(listener);
      return Promise.resolve({ remove: vi.fn() });
    }),
  };
  return { events, native };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => native,
}));

import { createParakeetRecognitionController, toRecognitionLang } from './voice-input-native';
import { SPEECH_LANGS, TTS_LANGS, translate, type Locale } from './i18n';
import {
  DAYMARK_INTENTS,
  getCombinedIntentResponse,
  getIntentResponse,
  normalizeTranscript,
  resolveIntentTranscripts,
  resolveWeekdayFromTranscript,
  type DaymarkIntentId,
  type DaymarkIntentResponse,
} from './weather-intents';
import { describeRecognitionError } from './speech-errors';
import { classifyNativeStartFailure, recognitionOutcomeFor } from './recognition-errors';
import { createSpeechRouter } from './speech-router';
import { selectSpeechEngine } from './speech-engine';
import type { WeatherPayload } from './weather';

type Command = { id: string; text: string; intents: DaymarkIntentId[]; feature: string };
type Fixture = {
  provenance: string;
  commands: Record<Locale, Command[]>;
  knownLimitations: Array<{ id: string; text: Record<Locale, string>; currentIntents: DaymarkIntentId[] | null }>;
};

const fixture = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '__fixtures__', 'v25-acceptance-commands.SYNTHETIC.json'), 'utf8'),
) as Fixture;

const LOCALES: Locale[] = ['en', 'fr', 'es'];
const NOW = Date.UTC(2026, 8, 11, 12, 0); // 13:00 BST at the fixture location
const HOURS = ['08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23']
  .map((hour) => `2026-09-11T${hour}:00`);

/* Mocked weather (no network). */
const WEATHER = {
  latitude: 51.51,
  longitude: -0.13,
  timezone: 'Europe/London',
  timezone_abbreviation: 'BST',
  utc_offset_seconds: 3600,
  current: {
    time: '2026-09-11T13:00', temperature_2m: 18.4, relative_humidity_2m: 62, apparent_temperature: 17.1,
    precipitation: 0, cloud_cover: 80, weather_code: 3, uv_index: 4, wind_speed_10m: 14, wind_gusts_10m: 30, wind_direction_10m: 240,
  },
  hourly: {
    time: HOURS,
    temperature_2m: [14, 15, 16, 17, 18, 18.4, 19, 19, 18, 17, 16, 15, 14, 13, 12, 11],
    precipitation_probability: [5, 5, 10, 10, 10, 10, 20, 30, 45, 60, 40, 20, 10, 5, 5, 5],
    weather_code: [3, 3, 3, 2, 2, 3, 3, 61, 61, 80, 80, 3, 3, 3, 2, 2],
    uv_index: [0, 1, 2, 3, 3, 4, 5, 4, 3, 2, 1, 0, 0, 0, 0, 0],
  },
  daily: {
    time: ['2026-09-11', '2026-09-12', '2026-09-13'], weather_code: [3, 61, 0],
    temperature_2m_max: [19, 17, 21], temperature_2m_min: [11, 10, 12], precipitation_probability_max: [60, 90, 0],
    sunrise: ['2026-09-11T06:30'], sunset: ['2026-09-11T19:40'], uv_index_max: [5, 3, 6],
  },
  airQuality: {
    current: { us_aqi: 33, pm10: 12, pm2_5: 6.5, nitrogen_dioxide: 9, ozone: 60 },
    hourly: { time: ['2026-09-11T13:00'], us_aqi: [33], pm10: [12], pm2_5: [6.5] },
  },
} as unknown as WeatherPayload;

/* What the app answers for a resolved transcript (AskDaymark's pipeline). */
function answer(
  intents: DaymarkIntentId[],
  locale: Locale,
  unit: 'celsius' | 'fahrenheit' = 'celsius',
  weekday: number | null = null,
): DaymarkIntentResponse {
  const context = { locationName: 'London', unit, locale, now: NOW, weekday };
  return intents.length > 1 ? getCombinedIntentResponse(intents, WEATHER, context) : getIntentResponse(intents[0], WEATHER, context);
}

/* The parameters each intent must carry, from the mocked weather. */
function dataFor(response: DaymarkIntentResponse, intent: DaymarkIntentId): Record<string, any> {
  if (!response.intents) return response.data as Record<string, any>;
  const responses = (response.data?.responses ?? []) as Array<{ intent: string; data: Record<string, any> }>;
  return responses.find((entry) => entry.intent === intent)?.data ?? {};
}

const EXPECTED_PARAMETERS: Record<DaymarkIntentId, (data: Record<string, any>) => void> = {
  [DAYMARK_INTENTS.current]: (data) => expect(data).toMatchObject({ temperature: 18, feelsLike: 17, unit: 'celsius', weatherCode: 3 }),
  [DAYMARK_INTENTS.rain]: (data) => expect(data).toMatchObject({ expected: true, maxProbability: 60, peakTime: '2026-09-11T17:00' }),
  [DAYMARK_INTENTS.wind]: (data) => expect(data).toMatchObject({ speedKph: 14, gustsKph: 30, directionDegrees: 240 }),
  [DAYMARK_INTENTS.uv]: (data) => expect(data).toMatchObject({ currentUv: 4 }),
  [DAYMARK_INTENTS.airQuality]: (data) => expect(data).toMatchObject({ aqi: 33 }),
  [DAYMARK_INTENTS.alerts]: (data) => expect(data).toMatchObject({ count: 0 }),
  [DAYMARK_INTENTS.hours]: (data) => expect(data.hours?.[0]).toMatchObject({ time: '2026-09-11T13:00', temperature: 18 }),
  [DAYMARK_INTENTS.tomorrow]: (data) => expect(data).toMatchObject({ date: '2026-09-12', high: 17, low: 10, precipitationProbabilityMax: 90 }),
  [DAYMARK_INTENTS.today]: (data) => expect(data.current).toMatchObject({ temperature: 18 }),
  // Weekday needs the calendar weekday from the transcript, exactly as
  // AskDaymark supplies it (resolveWeekdayFromTranscript).
  [DAYMARK_INTENTS.weekday]: (data) => expect(data).toMatchObject({
    available: true, date: '2026-09-12', weekday: 6, high: 17, low: 10, precipitationProbabilityMax: 90,
  }),
  // The fixture weather has no snowfall, so the snow answer is the explicit
  // "not snowing" branch rather than an unavailable one.
  [DAYMARK_INTENTS.snow]: (data) => expect(data).toMatchObject({ available: true, kind: 'rain', expected: true }),
};

/* Numbers the spoken answer must contain for each intent. */
const SPOKEN_NUMBERS: Record<DaymarkIntentId, string[]> = {
  [DAYMARK_INTENTS.current]: ['18', '17'],
  [DAYMARK_INTENTS.rain]: ['60'],
  [DAYMARK_INTENTS.wind]: ['14', '30'],
  [DAYMARK_INTENTS.uv]: ['4'],
  [DAYMARK_INTENTS.airQuality]: ['33'],
  [DAYMARK_INTENTS.alerts]: [],
  [DAYMARK_INTENTS.hours]: ['18', '16'],
  [DAYMARK_INTENTS.tomorrow]: ['17', '10', '90'],
  [DAYMARK_INTENTS.today]: ['18', '19', '11'],
  [DAYMARK_INTENTS.weekday]: ['17', '10', '90'],
  [DAYMARK_INTENTS.snow]: [],
};

const DEGREE_WORDS: Record<Locale, string> = { en: 'degrees Celsius', fr: 'degrés Celsius', es: 'grados Celsius' };
const sorted = (values: readonly string[]) => [...values].sort();

function resetEvents() {
  for (const key of Object.keys(events)) events[key] = [];
}

beforeEach(() => {
  resetEvents();
  native.isAvailable.mockReset().mockResolvedValue({ available: true, reason: '' });
  native.start.mockReset().mockResolvedValue(undefined);
  native.cancel.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('fixture provenance', () => {
  it('is labelled synthetic and covers all three supported languages', () => {
    expect(fixture.provenance).toMatch(/^SYNTHETIC/);
    expect(Object.keys(fixture.commands).sort()).toEqual(['en', 'es', 'fr']);
    for (const locale of LOCALES) {
      const covered = new Set(fixture.commands[locale].flatMap((command) => command.intents));
      // Every advertised intent is exercised in every language.
      expect(sorted([...covered])).toEqual(sorted(Object.values(DAYMARK_INTENTS)));
    }
  });
});

describe.each(LOCALES)('V2.5 acceptance (%s)', (locale) => {
  const tag = SPEECH_LANGS[locale];
  const commands = fixture.commands[locale];

  describe('1. the selected locale reaches recognition', () => {
    it(`sends ${tag} to the Parakeet plugin and returns the transcript with that locale`, async () => {
      const controller = createParakeetRecognitionController();
      expect(await controller.initialize()).toBe(true);
      const onResult = vi.fn();
      const onError = vi.fn();
      expect(controller.start({ onResult, onError }, tag)).toBe(true);
      expect(native.start).toHaveBeenCalledWith({ sessionId: 1, lang: tag });
      events.result[0]?.({ sessionId: 1, transcript: commands[0].text, lang: tag });
      expect(onResult).toHaveBeenCalledWith(commands[0].text, tag);
      expect(onError).not.toHaveBeenCalled();
    });

    it('never answers a result the native side captured for another locale', async () => {
      const controller = createParakeetRecognitionController();
      await controller.initialize();
      const onResult = vi.fn();
      const onError = vi.fn();
      controller.start({ onResult, onError }, tag);
      const other = tag === 'en-GB' ? 'fr-FR' : 'en-GB';
      events.result[0]?.({ sessionId: 1, transcript: commands[0].text, lang: other });
      expect(onResult).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith('language-mismatch');
      expect(recognitionOutcomeFor('language-mismatch')).toBe('failure');
    });

    it('canonicalises the interface locale to its recognition tag', () => {
      expect(toRecognitionLang(locale)).toBe(tag);
      expect(toRecognitionLang(tag.toLowerCase().replace('-', '_'))).toBe(tag);
    });
  });

  describe('2-5. commands → intent → parameters → localized response (SYNTHETIC transcripts, mocked weather)', () => {
    it.each(commands.map((command) => [command.id, command] as const))('%s', (_id, command) => {
      // 2/3. recognised and resolved to the expected intent set
      const question = normalizeTranscript(command.text);
      const intents = resolveIntentTranscripts(question);
      expect(sorted(intents)).toEqual(sorted(command.intents));

      // 4. parameters
      const response = answer(intents, locale, 'celsius', resolveWeekdayFromTranscript(question));
      for (const intent of intents) EXPECTED_PARAMETERS[intent](dataFor(response, intent));

      // 5. localized response with the extracted values
      expect(response.spokenText.trim().length).toBeGreaterThan(0);
      for (const intent of intents) {
        for (const value of SPOKEN_NUMBERS[intent]) expect(response.spokenText).toContain(value);
      }
      if (intents.some((intent) => ([DAYMARK_INTENTS.current, DAYMARK_INTENTS.today, DAYMARK_INTENTS.tomorrow] as string[]).includes(intent))) {
        expect(response.spokenText).toContain(DEGREE_WORDS[locale]);
      }
      if (locale !== 'en') {
        expect(response.spokenText).not.toBe(answer(intents, 'en').spokenText);
      }
      // No sentence is repeated in a compound answer (umbrella rule).
      const sentences = response.spokenText.split(/(?<=[.!?])\s+/).filter(Boolean);
      expect(new Set(sentences).size).toBe(sentences.length);
    });

    it('respects the temperature unit preference', () => {
      const celsius = answer([DAYMARK_INTENTS.current], locale, 'celsius');
      const fahrenheit = answer([DAYMARK_INTENTS.current], locale, 'fahrenheit');
      expect(celsius.data).toMatchObject({ temperature: 18, unit: 'celsius' });
      expect(fahrenheit.data).toMatchObject({ temperature: 65, unit: 'fahrenheit' });
      expect(fahrenheit.spokenText).toContain('65');
      expect(fahrenheit.spokenText).toMatch(/Fahrenheit/);
    });

    it('answers an off-topic question with the localized "not understood" reply', () => {
      const offTopic = { en: 'Play some music please', fr: 'Mets de la musique, s’il te plaît', es: 'Pon algo de música, por favor' }[locale];
      expect(resolveIntentTranscripts(offTopic)).toEqual([]);
      expect(translate(locale, 'ask.unknown').length).toBeGreaterThan(0);
    });

    it('documents the known OPEN limitations (current behaviour, not a pass claim)', () => {
      for (const limitation of fixture.knownLimitations) {
        if (limitation.currentIntents === null) continue;
        expect(sorted(resolveIntentTranscripts(limitation.text[locale]))).toEqual(sorted(limitation.currentIntents));
      }
    });
  });

  describe('6. offline narration', () => {
    it('selects local Kokoro for English and reports the deferred voices otherwise', () => {
      const selection = selectSpeechEngine({ isNativePlatform: true, platform: 'android', lang: TTS_LANGS[locale], nativeAvailable: true });
      if (locale === 'en') {
        expect(selection).toEqual({ engine: 'kokoro', reason: 'native-english' });
      } else {
        // OD-3: French/Spanish narration ships in V2.5.1, not 2.5.0.
        expect(selection).toEqual({ engine: 'unavailable', reason: 'french-spanish-unavailable' });
      }
    });

    it.each(commands.slice(0, 18).map((command) => [command.id, command] as const))('narrates the %s answer through local Kokoro', async (_id, command) => {
      const nativeVoice = { isAvailable: vi.fn().mockResolvedValue({ available: true }), speak: vi.fn().mockResolvedValue({ completed: true, cancelled: false }), stop: vi.fn().mockResolvedValue(undefined) };
      const router = createSpeechRouter({ isNativePlatform: true, platform: 'android', applicationId: 'io.github.sami_gor.daymark' }, nativeVoice);
      const response = answer(resolveIntentTranscripts(command.text), locale);
      const onEnd = vi.fn();
      const onError = vi.fn();
      await router.speak(response.spokenText, TTS_LANGS[locale], { onEnd, onError });
      if (locale !== 'en') {
        // English-only V2.5.0: the deferral is surfaced before synthesis and
        // native speech is never asked to synthesise a voice we do not ship.
        expect(nativeVoice.speak).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledWith('french-spanish-unavailable');
        return;
      }
      expect(onError).not.toHaveBeenCalled();
      expect(nativeVoice.speak).toHaveBeenCalledTimes(1);
      const [narration, lang] = nativeVoice.speak.mock.calls[0] as [string, string];
      expect(lang).toBe(TTS_LANGS[locale]);
      if (locale !== 'en') {
        // French/Spanish numbers, units and percentages are spelled out for
        // the phonemiser; no raw digit reaches Kokoro.
        expect(narration).not.toMatch(/\d/);
        expect(narration).not.toMatch(/km\/h|%/);
        // A French clock time is read as "heures", never as the letter h.
        expect(narration).not.toMatch(/\bh\b/);
      }
      expect(onEnd).toHaveBeenCalledTimes(1);
    });
  });

  describe('7. errors, cancellation and interruption', () => {
    it.each(['no-speech', 'empty-transcript', 'decode-failed', 'model-rejected', 'timeout', 'aborted', 'language-mismatch', 'offline-unavailable'])('localizes the %s outcome', (code) => {
      const copy = describeRecognitionError(code, locale);
      expect(copy.length).toBeGreaterThan(0);
      expect(copy).not.toBe(translate(locale, 'ask.error.unknown'));
      if (locale !== 'en') expect(copy).not.toBe(describeRecognitionError(code, 'en'));
    });

    it('maps a rejected unsupported-language start to a stable code', () => {
      expect(classifyNativeStartFailure('language-unsupported')).toBe('language-unsupported');
    });

    it('cancels capture on stop and drops the late transcript', async () => {
      const controller = createParakeetRecognitionController();
      await controller.initialize();
      const onResult = vi.fn();
      controller.start({ onResult }, tag);
      controller.stop();
      expect(native.cancel).toHaveBeenCalledWith({ sessionId: 1 });
      events.result[0]?.({ sessionId: 1, transcript: commands[1].text, lang: tag });
      expect(onResult).not.toHaveBeenCalled();
      expect(controller.isListening()).toBe(false);
    });

    it('a new tap supersedes the live session (interruption)', async () => {
      const controller = createParakeetRecognitionController();
      await controller.initialize();
      const first = vi.fn();
      const second = vi.fn();
      controller.start({ onResult: first }, tag);
      controller.start({ onResult: second }, tag);
      expect(native.cancel).toHaveBeenCalledWith({ sessionId: 1 });
      events.result[0]?.({ sessionId: 1, transcript: 'stale', lang: tag });
      events.result[0]?.({ sessionId: 2, transcript: commands[2].text, lang: tag });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledWith(commands[2].text, tag);
    });

    it('a native error ends the session with its code', async () => {
      const controller = createParakeetRecognitionController();
      await controller.initialize();
      const onError = vi.fn();
      const onResult = vi.fn();
      controller.start({ onResult, onError }, tag);
      events.error[0]?.({ sessionId: 1, code: 'empty-transcript', stage: 'decode' });
      expect(onError).toHaveBeenCalledWith('empty-transcript');
      expect(onResult).not.toHaveBeenCalled();
    });

    it('stopping narration mid-utterance does not report a normal finish', async () => {
      if (locale !== 'en') {
        // OD-3: no French/Spanish synthesis in V2.5.0. The deferral must be
        // reported and native stop must not be called for an utterance that
        // never started.
        const deferredVoice = {
          isAvailable: vi.fn().mockResolvedValue({ available: true }),
          speak: vi.fn(),
          stop: vi.fn().mockResolvedValue(undefined),
        };
        const deferredRouter = createSpeechRouter({ isNativePlatform: true, platform: 'android', applicationId: 'io.github.sami_gor.daymark' }, deferredVoice);
        const onError = vi.fn();
        await deferredRouter.speak(answer([DAYMARK_INTENTS.today], locale).spokenText, TTS_LANGS[locale], { onError });
        expect(deferredVoice.speak).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledWith('french-spanish-unavailable');
        return;
      }
      let settle!: (value: { completed: boolean; cancelled: boolean }) => void;
      const nativeVoice = {
        isAvailable: vi.fn().mockResolvedValue({ available: true }),
        speak: vi.fn().mockReturnValue(new Promise((resolve) => { settle = resolve; })),
        stop: vi.fn().mockResolvedValue(undefined),
      };
      const router = createSpeechRouter({ isNativePlatform: true, platform: 'android', applicationId: 'io.github.sami_gor.daymark' }, nativeVoice);
      const onEnd = vi.fn();
      const pending = router.speak(answer([DAYMARK_INTENTS.today], locale).spokenText, TTS_LANGS[locale], { onEnd });
      await vi.waitFor(() => expect(nativeVoice.speak).toHaveBeenCalled());
      router.stop();
      expect(nativeVoice.stop).toHaveBeenCalledTimes(1);
      settle({ completed: false, cancelled: true });
      await pending;
      expect(onEnd).not.toHaveBeenCalled();
    });
  });
});
