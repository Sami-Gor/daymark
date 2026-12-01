import { describe, expect, it, vi } from 'vitest';

import { createSpeechLifecycle } from './speech-lifecycle';

function setup() {
  const stop = vi.fn();
  const onCancelled = vi.fn();
  const lifecycle = createSpeechLifecycle({ stop, onCancelled });
  return { lifecycle, stop, onCancelled };
}

describe('createSpeechLifecycle', () => {
  it('cancels exactly once when the app is backgrounded while narrating', () => {
    const { lifecycle, stop, onCancelled } = setup();
    lifecycle.begin();

    lifecycle.handleAppStateChange(false);

    expect(stop).toHaveBeenCalledTimes(1);
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(lifecycle.isActive()).toBe(false);
  });

  it('deduplicates repeated pause signals for one background transition', () => {
    const { lifecycle, stop, onCancelled } = setup();
    lifecycle.begin();

    // Android can deliver appStateChange(false), pause, and a repeat.
    lifecycle.handleAppStateChange(false);
    lifecycle.handleAppStateChange(false);
    lifecycle.handleAppStateChange(false);

    expect(stop).toHaveBeenCalledTimes(1);
    expect(onCancelled).toHaveBeenCalledTimes(1);
  });

  it('does not cancel when the app is backgrounded with nothing playing', () => {
    const { lifecycle, stop, onCancelled } = setup();

    lifecycle.handleAppStateChange(false);

    expect(stop).not.toHaveBeenCalled();
    expect(onCancelled).not.toHaveBeenCalled();
  });

  it('allows a fresh cancellation after resuming and narrating again', () => {
    const { lifecycle, stop, onCancelled } = setup();

    lifecycle.begin();
    lifecycle.handleAppStateChange(false);
    lifecycle.handleAppStateChange(true);
    lifecycle.begin();
    lifecycle.handleAppStateChange(false);

    expect(stop).toHaveBeenCalledTimes(2);
    expect(onCancelled).toHaveBeenCalledTimes(2);
  });

  it('treats an explicit stop as idempotent', () => {
    const { lifecycle, stop, onCancelled } = setup();
    lifecycle.begin();

    lifecycle.cancel();
    lifecycle.cancel();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(onCancelled).toHaveBeenCalledTimes(1);
  });

  it('does not turn a cancelled utterance into a completion', () => {
    const { lifecycle, stop, onCancelled } = setup();
    lifecycle.begin();
    lifecycle.handleAppStateChange(false);

    // A late terminal callback from the native side is stale.
    lifecycle.complete();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(lifecycle.isActive()).toBe(false);
  });

  it('ignores a late background signal after the narration already finished', () => {
    const { lifecycle, stop, onCancelled } = setup();
    lifecycle.begin();
    lifecycle.complete();

    lifecycle.handleAppStateChange(false);

    expect(stop).not.toHaveBeenCalled();
    expect(onCancelled).not.toHaveBeenCalled();
  });
});
