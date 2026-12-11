// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/*
 * Component-level cover for the AskDaymark voice pipeline.
 *
 * These exist because the 2026-12-09 device run shipped answers with no audio:
 * every unit test was green while the orchestration (recognition end -> async
 * answer -> narration) was never exercised.
 */

type RecognitionOptions = {
  lang?: string;
  locale?: string;
  onTranscript?: (transcript: string, lang: string) => void;
};

const controller: {
  setListening?: (value: boolean) => void;
  options?: RecognitionOptions;
  stop: () => void;
} = {
  stop: () => controller.setListening?.(false),
};

vi.mock('@/hooks/use-speech-recognition', async () => {
  const React = await import('react');
  return {
    useSpeechRecognition: () => {
      const [isListening, setIsListening] = React.useState(false);
      controller.setListening = setIsListening;
      controller.stop = () => setIsListening(false);
      return {
        supported: true,
        supportResolved: true,
        isListening,
        error: '',
        errorCode: '',
        errorKind: 'silence',
        start: (options: RecognitionOptions) => {
          controller.options = options;
          setIsListening(true);
          return true;
        },
        stop: () => setIsListening(false),
      };
    },
  };
});

const resolveSpokenWeather = vi.fn();
vi.mock('@/lib/spoken-weather', () => ({
  resolveSpokenWeather: (...args: unknown[]) => resolveSpokenWeather(...args),
}));

const { AskDaymark } = await import('./AskDaymark');
const { LocaleProvider } = await import('@/hooks/use-locale');


const PLACE = { name: 'Hillingdon', latitude: 51.55, longitude: -0.45 };
const WEATHER = {
  current: { time: '2026-12-09T11:00', temperature_2m: 11, weather_code: 3 },
  daily: { time: ['2026-12-09'], weather_code: [3], temperature_2m_max: [12], temperature_2m_min: [7] },
} as never;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(overrides: Partial<{ speak: () => boolean; stopSpeech: () => void }> = {}) {
  const speak = vi.fn((_text: string, _lang?: string) => (overrides.speak ? overrides.speak() : true));
  const stopSpeech = vi.fn(overrides.stopSpeech ?? (() => {}));
  const onSpokenPlace = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <LocaleProvider>{children}</LocaleProvider>;
  const view = render(
    <AskDaymark
      weather={WEATHER}
      place={PLACE as never}
      unit="celsius"
      narrationActive={false}
      speak={speak}
      stopSpeech={stopSpeech}
      onSpokenPlace={onSpokenPlace}
    />,
    { wrapper },
  );
  return { speak, stopSpeech, onSpokenPlace, ...view };
}

async function flush() {
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  resolveSpokenWeather.mockReset();
  resolveSpokenWeather.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AskDaymark narration', () => {
  it('speaks the answer when it resolves after recognition has ended', async () => {
    const pending = deferred<null>();
    resolveSpokenWeather.mockReturnValue(pending.promise);
    const { speak } = setup();

    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    expect(controller.options?.onTranscript).toBeTypeOf('function');

    // Transcript arrives, then recognition ends, then the answer resolves:
    // exactly the production ordering that produced silent answers.
    act(() => { controller.options?.onTranscript?.("what's the weather", 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();
    expect(speak).not.toHaveBeenCalled();

    await act(async () => { pending.resolve(null); });
    await flush();

    expect(speak).toHaveBeenCalledTimes(1);
    expect(String(speak.mock.calls[0][0])).toMatch(/degrees|overcast|feels/i);
  });

  it('waits while recognition is still listening, then speaks once', async () => {
    const { speak } = setup();

    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    act(() => { controller.options?.onTranscript?.("what's the weather", 'en-GB'); });
    await flush();

    expect(speak).not.toHaveBeenCalled();

    act(() => { controller.setListening?.(false); });
    await flush();

    expect(speak).toHaveBeenCalledTimes(1);
  });

  it('narrates the unknown-intent reply instead of leaving it silent', async () => {
    const { speak } = setup();

    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    act(() => { controller.options?.onTranscript?.('with in paris', 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();

    expect(screen.getByTestId('ask-answer').textContent).toMatch(/I can help/i);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(String(speak.mock.calls[0][0])).toMatch(/I can help/i);
  });

  it('does not speak a stale answer when a newer question has started', async () => {
    const first = deferred<null>();
    const second = deferred<null>();
    resolveSpokenWeather
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { speak } = setup();

    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    const firstTranscript = controller.options?.onTranscript;
    act(() => { firstTranscript?.("what's the weather", 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();

    // Second question starts before the first one answers.
    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    const secondTranscript = controller.options?.onTranscript;
    act(() => { secondTranscript?.('will it rain tomorrow', 'en-GB'); });

    await act(async () => { first.resolve(null); });
    await flush();
    expect(speak).not.toHaveBeenCalled();

    act(() => { controller.setListening?.(false); });
    await act(async () => { second.resolve(null); });
    await flush();

    expect(speak).toHaveBeenCalledTimes(1);
    expect(String(speak.mock.calls[0][0])).toMatch(/rain/i);
  });

  it('treats "Stop" as a control word and never narrates it', async () => {
    const { speak, stopSpeech } = setup();

    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    const stopCallsAfterAsk = stopSpeech.mock.calls.length;

    act(() => { controller.options?.onTranscript?.('Stop', 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();

    expect(stopSpeech.mock.calls.length).toBeGreaterThan(stopCallsAfterAsk);
    expect(speak).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ask-answer')).toBeNull();
    expect(resolveSpokenWeather).not.toHaveBeenCalled();
  });

  it('clears stale pending narration when a new question starts', async () => {
    const { speak } = setup();

    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    act(() => { controller.options?.onTranscript?.("what's the weather", 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();
    expect(speak).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ask-answer')).toBeTruthy();

    // Starting another question clears the previous exchange before answering,
    // so a stale answer can neither show nor speak over the new session.
    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    expect(screen.queryByTestId('ask-answer')).toBeNull();
    expect(speak).toHaveBeenCalledTimes(1);
  });
});

describe('AskDaymark place resolution', () => {
  it('asks the geocoder only after a transcript exists', async () => {
    const { speak } = setup();
    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    expect(resolveSpokenWeather).not.toHaveBeenCalled();
    act(() => { controller.options?.onTranscript?.('weather in paris', 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();
    expect(resolveSpokenWeather).toHaveBeenCalledWith('weather in paris', expect.anything());
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it('hands a resolved city and its payload to the app exactly once', async () => {
    const parisWeather = { current: { time: '2026-12-09T11:00', temperature_2m: 5, weather_code: 61 }, daily: { time: ['2026-12-09'], weather_code: [61], temperature_2m_max: [11], temperature_2m_min: [4] } };
    const parisPlace = { name: 'Paris', latitude: 48.85, longitude: 2.35 };
    resolveSpokenWeather.mockResolvedValue({
      kind: 'resolved',
      weather: parisWeather,
      locationName: 'Paris',
      place: parisPlace,
    });
    const { onSpokenPlace, speak } = setup();

    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    act(() => { controller.options?.onTranscript?.('weather in paris', 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();

    expect(onSpokenPlace).toHaveBeenCalledTimes(1);
    expect(onSpokenPlace).toHaveBeenCalledWith(parisPlace, parisWeather);
    // The answer is built from the same payload, so text and card cannot diverge.
    expect(screen.getByTestId('ask-answer').textContent).toMatch(/Paris/i);
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it('does not change the selected place for a question without a place', async () => {
    const { onSpokenPlace } = setup();
    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    act(() => { controller.options?.onTranscript?.("what's the weather", 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();
    expect(onSpokenPlace).not.toHaveBeenCalled();
  });

  it('does not change the selected place when the named city is not found', async () => {
    resolveSpokenWeather.mockResolvedValue({ kind: 'not-found', requestedName: 'nowhereville' });
    const { onSpokenPlace } = setup();
    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    act(() => { controller.options?.onTranscript?.('weather in Nowhereville', 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();
    expect(onSpokenPlace).not.toHaveBeenCalled();
  });

  it('narrates the not-found reply for a named place that does not resolve', async () => {
    resolveSpokenWeather.mockResolvedValue({ kind: 'not-found', requestedName: 'nowhereville' });
    const { speak } = setup();
    act(() => { screen.getByTestId('button-ask-daymark').click(); });
    act(() => { controller.options?.onTranscript?.('weather in Nowhereville', 'en-GB'); });
    act(() => { controller.setListening?.(false); });
    await flush();
    expect(screen.getByTestId('ask-answer').textContent).toMatch(/nowhereville/i);
    expect(speak).toHaveBeenCalledTimes(1);
  });
});
