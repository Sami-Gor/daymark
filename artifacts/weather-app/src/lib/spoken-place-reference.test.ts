import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractPlaceName,
  extractPlaceReference,
  resolveSpokenPlace,
} from './weather-intents';

/*
 * Regression cover for the device defect of 2026-12-09: "What's the weather?"
 * was answered with "I couldn't find what's in the location search…" because
 * the contraction "what's" survived the place stop-word filter (the list holds
 * "whats", the transcript keeps the apostrophe) and was then geocoded as a
 * city.
 */
describe('spoken place extraction — generic weather questions', () => {
  it.each([
    "what's the weather",
    "what's the weather?",
    "what's the weather like",
    "how's the weather",
    "what is the weather",
    'whats the weather',
    'the weather',
    'weather',
    'weather for the next few hours',
  ])('does not extract a place from %j', (transcript) => {
    expect(extractPlaceName(transcript)).toBeNull();
    expect(extractPlaceReference(transcript)).toBeNull();
  });

  it.each([
    ["what's the weather in Paris", 'paris'],
    ['weather in Uxbridge', 'uxbridge'],
    ['weather in Madrid', 'madrid'],
    ['weather in Paris', 'paris'],
    ['meteo a Paris', 'paris'],
    ['tiempo en Madrid', 'madrid'],
  ])('still extracts %j as %s', (transcript, expected) => {
    expect(extractPlaceName(transcript)).toBe(expected);
    expect(extractPlaceReference(transcript)).toEqual({ name: expected, confident: true });
  });

  it('marks a word-order guess as not confident and a preposition as confident', () => {
    // "Uxbridge weather" has no preposition: the name is inferred from order.
    expect(extractPlaceReference('Uxbridge weather')).toEqual({ name: 'uxbridge', confident: false });
    expect(extractPlaceReference('weather in Uxbridge')).toEqual({ name: 'uxbridge', confident: true });
  });

  it('does not treat a surviving contraction as a word-order place', () => {
    // Belt and braces on top of the stop-word fix: the heuristic pattern must
    // never hand back an apostrophe-bearing fragment as a place name.
    expect(extractPlaceReference("where's the weather")).toBeNull();
  });
});

describe('spoken place resolution — confidence', () => {
  const noResults = () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => JSON.stringify({}),
    }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  afterEach(() => vi.unstubAllGlobals());

  it('reports a prepositional name that geocoding cannot find', async () => {
    noResults();
    await expect(resolveSpokenPlace('weather in Nowhereville', 'en-GB')).resolves.toEqual({
      requestedName: 'nowhereville',
      confident: true,
      place: null,
    });
  });

  it('marks a word-order guess that geocoding cannot find as not confident', async () => {
    noResults();
    const resolved = await resolveSpokenPlace('Nowhereville weather', 'en-GB');
    expect(resolved).toEqual({ requestedName: 'nowhereville', confident: false, place: null });
  });

  it('never calls the geocoder for a generic weather question', async () => {
    const fetchMock = noResults();
    await expect(resolveSpokenPlace("what's the weather", 'en-GB')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
