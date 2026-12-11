import { describe, expect, it } from 'vitest';
import { isCancellationCommand } from './speech-cancel';

describe('spoken cancellation', () => {
  it.each(['Stop', 'stop.', 'STOP', 'Stop it', 'never mind', 'Arrête', 'arrête-toi', 'Para', 'silencio'])(
    'treats %j as a control word',
    (phrase) => {
      expect(isCancellationCommand(phrase)).toBe(true);
    },
  );

  it.each([
    'will it rain tomorrow, stop if so',
    'is it going to stop raining',
    "what's the weather",
    'para mañana',
    'weather in Paris',
    '',
  ])('keeps %j as a weather question', (phrase) => {
    expect(isCancellationCommand(phrase)).toBe(false);
  });

  it('ignores null and undefined', () => {
    expect(isCancellationCommand(null)).toBe(false);
    expect(isCancellationCommand(undefined)).toBe(false);
  });
});
