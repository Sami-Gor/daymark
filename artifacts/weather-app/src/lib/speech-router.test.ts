import { describe, expect, it, vi } from 'vitest';

import { classifyNativeNarrationFailure, createSpeechRouter } from './speech-router';
import { normalizeNarrationText } from './speech-number-normalizer';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeNative(available = true, reason?: string) {
  return {
    isAvailable: vi.fn().mockResolvedValue({ available, reason }),
    speak: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
  };
}

const android = { isNativePlatform: true, platform: 'android' };

describe('createSpeechRouter', () => {
  it('is supported only on Android', () => {
    expect(createSpeechRouter(android, makeNative()).supported()).toBe(true);
    expect(createSpeechRouter({ isNativePlatform: false, platform: 'web' }, makeNative()).supported()).toBe(false);
    expect(createSpeechRouter({ isNativePlatform: true, platform: 'ios' }, makeNative()).supported()).toBe(false);
  });

  it('routes English to native Kokoro and stop to the same engine', async () => {
    const pending = deferred<void>();
    const native = makeNative();
    native.speak.mockReturnValue(pending.promise);
    const router = createSpeechRouter(android, native);
    const handlers = { onEnd: vi.fn(), onError: vi.fn() };
    void router.speak('Good morning.', 'en-GB', handlers);
    await Promise.resolve(); await Promise.resolve();
    expect(native.speak).toHaveBeenCalledWith('Good morning.', 'en-GB', undefined);
    router.stop();
    expect(native.stop).toHaveBeenCalledTimes(1);
    pending.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(handlers.onEnd).not.toHaveBeenCalled();
  });

  it('refuses French and Spanish narration before synthesis in the English-only build', async () => {
    // OD-3: V2.5.0 ships English narration only. The deferral must surface as
    // a stable code and must never reach native synthesis with a voice that is
    // not packaged.
    const native = makeNative();
    const router = createSpeechRouter(android, native);
    const onError = vi.fn();
    await router.speak('Bonjour.', 'fr-FR', { onError });
    await router.speak('Buenos días.', 'es-ES', { onError });
    expect(native.speak).not.toHaveBeenCalled();
    expect(onError).toHaveBeenNthCalledWith(1, 'french-spanish-unavailable');
    expect(onError).toHaveBeenNthCalledWith(2, 'french-spanish-unavailable');
  });

  it('normalises numbers for the deferred locales at the text layer', async () => {
    // The router no longer sends fr/es text to the engine in V2.5.0, but the
    // normaliser itself must stay correct so V2.5.1 can enable the voices
    // without re-deriving the spoken-number rules.
    expect(normalizeNarrationText('Il fait 12 degrés avec 25 km/h.', 'fr-FR')).toContain('douze');
    expect(normalizeNarrationText('Il fait 12 degrés avec 25 km/h.', 'fr-FR')).toContain('vingt-cinq');
    expect(normalizeNarrationText('Hace 12 grados con 25 km/h.', 'es-ES')).toContain('doce');
    expect(normalizeNarrationText('Hace 12 grados con 25 km/h.', 'es-ES')).toContain('veinticinco');
  });

  it('passes a TTS segmentation plan for a long briefing', async () => {
    const native = makeNative();
    const router = createSpeechRouter(android, native);
    const text = "It's 23 degrees in London, mostly clear, feels like 22 degrees. Rain isn't expected for the rest of today.";
    await router.speak(text, 'en-GB', {});
    const [, , segments] = native.speak.mock.calls[0] as unknown as [string, string, string[] | undefined];
    expect(segments?.length).toBeGreaterThan(1);
    expect(segments?.join('')).toBe(text);
  });

  it('cancels during availability check', async () => {
    const availability = deferred<{ available: boolean }>();
    const native = makeNative();
    native.isAvailable.mockReturnValue(availability.promise);
    const router = createSpeechRouter(android, native);
    void router.speak('Bonjour.', 'fr-FR', {});
    router.stop();
    availability.resolve({ available: true });
    await Promise.resolve(); await Promise.resolve();
    expect(native.speak).not.toHaveBeenCalled();
  });

  it('surfaces native failures and preserves stable codes', async () => {
    const native = makeNative();
    native.speak.mockRejectedValue(new Error('Kokoro asset integrity mismatch for bm_fable.bin'));
    const router = createSpeechRouter(android, native);
    const onError = vi.fn();
    await router.speak('Good morning.', 'en-GB', { onError });
    expect(onError).toHaveBeenCalledWith('voice-asset-invalid');
    expect(classifyNativeNarrationFailure(new Error('AudioTrack.write failed: -4'))).toBe('playback-failed');
  });

  it('rejects unsupported languages and unavailable native without fallback', async () => {
    const router = createSpeechRouter(android, makeNative());
    const onError = vi.fn();
    await router.speak('Guten Morgen.', 'de-DE', { onError });
    expect(onError).toHaveBeenCalledWith('unsupported-language');
    const unavailable = createSpeechRouter(android, makeNative(false, 'model-init-failed'));
    const onError2 = vi.fn();
    await unavailable.speak('Good morning.', 'en-GB', { onError: onError2 });
    expect(onError2).toHaveBeenCalledWith('model-init-failed');
  });

  it('does not emit completion for superseded speech', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const native = makeNative();
    native.speak.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const router = createSpeechRouter(android, native);
    const firstHandlers = { onEnd: vi.fn(), onError: vi.fn() };
    const secondHandlers = { onEnd: vi.fn(), onError: vi.fn() };
    void router.speak('First.', 'en-GB', firstHandlers);
    await Promise.resolve(); await Promise.resolve();
    void router.speak('Second.', 'en-GB', secondHandlers);
    await Promise.resolve(); await Promise.resolve();
    expect(native.stop).not.toHaveBeenCalled();
    first.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(firstHandlers.onEnd).not.toHaveBeenCalled();
    second.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(secondHandlers.onEnd).toHaveBeenCalledTimes(1);
  });

  it('reports a native cancellation as stopped, never as completion', async () => {
    const native = makeNative();
    native.speak.mockResolvedValue({ completed: false, cancelled: true });
    const router = createSpeechRouter(android, native);
    const onEnd = vi.fn();
    const onCancelled = vi.fn();
    await router.speak('Good morning.', 'en-GB', { onEnd, onCancelled });
    expect(onEnd).not.toHaveBeenCalled();
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(router.activeEngine()).toBeNull();
  });

  it('delivers exactly one native stop for repeated background callbacks', async () => {
    const pending = deferred<{ completed: boolean; cancelled: boolean }>();
    const native = makeNative();
    native.speak.mockReturnValue(pending.promise);
    const router = createSpeechRouter(android, native);
    const onEnd = vi.fn();
    const onCancelled = vi.fn();
    void router.speak('Good morning.', 'en-GB', { onEnd, onCancelled });
    await Promise.resolve(); await Promise.resolve();
    router.stop();
    router.stop();
    router.stop();
    expect(native.stop).toHaveBeenCalledTimes(1);
    pending.resolve({ completed: false, cancelled: true });
    await Promise.resolve(); await Promise.resolve();
    expect(onEnd).not.toHaveBeenCalled();
    expect(onCancelled).not.toHaveBeenCalled();
    expect(router.activeEngine()).toBeNull();
  });

  it('re-arms cancellation for a new utterance after a stop', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const native = makeNative();
    native.speak.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const router = createSpeechRouter(android, native);
    const firstHandlers = { onEnd: vi.fn(), onCancelled: vi.fn() };
    const secondHandlers = { onEnd: vi.fn(), onCancelled: vi.fn() };

    void router.speak('First.', 'en-GB', firstHandlers);
    await Promise.resolve(); await Promise.resolve();
    router.stop();
    expect(native.stop).toHaveBeenCalledTimes(1);

    void router.speak('Second.', 'en-GB', secondHandlers);
    await Promise.resolve(); await Promise.resolve();
    router.stop();
    expect(native.stop).toHaveBeenCalledTimes(2);

    first.resolve(); await Promise.resolve(); await Promise.resolve();
    second.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(firstHandlers.onEnd).not.toHaveBeenCalled();
    expect(secondHandlers.onEnd).not.toHaveBeenCalled();
    expect(secondHandlers.onCancelled).not.toHaveBeenCalled();
    expect(router.activeEngine()).toBeNull();
  });

  it('ignores a native failure that arrives after the utterance was cancelled', async () => {
    const pending = deferred<void>();
    const native = makeNative();
    native.speak.mockReturnValue(pending.promise);
    const router = createSpeechRouter(android, native);
    const onError = vi.fn();
    const onCancelled = vi.fn();

    void router.speak('Good morning.', 'en-GB', { onError, onCancelled });
    await Promise.resolve(); await Promise.resolve();
    router.stop();
    pending.reject(new Error('AudioTrack.write failed: -4'));
    await Promise.resolve(); await Promise.resolve();

    expect(onError).not.toHaveBeenCalled();
    expect(onCancelled).not.toHaveBeenCalled();
    expect(router.activeEngine()).toBeNull();
  });

  it('does not start late playback when backgrounded during preparation', async () => {
    const availability = deferred<{ available: boolean }>();
    const native = makeNative();
    native.isAvailable.mockReturnValue(availability.promise);
    const router = createSpeechRouter(android, native);
    void router.speak('Good morning.', 'en-GB', {});
    router.stop();
    availability.resolve({ available: true });
    await Promise.resolve(); await Promise.resolve();
    expect(native.speak).not.toHaveBeenCalled();
    expect(router.activeEngine()).toBeNull();
  });

  it('does not stop the native engine after a completed utterance', async () => {
    const native = makeNative();
    const router = createSpeechRouter(android, native);
    await router.speak('Good morning.', 'en-GB', {});
    router.stop();
    expect(native.stop).not.toHaveBeenCalled();
  });
});