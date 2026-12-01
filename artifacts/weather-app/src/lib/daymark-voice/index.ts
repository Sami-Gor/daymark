import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/*
 * Platform-neutral DaymarkVoice interface.
 *
 * Android implements this over the bundled Kokoro engine (Apache-2.0), not
 * Piper. iOS and web have placeholder implementations for now. Android
 * narration uses only this local engine (never the system TTS or browser
 * speech) for English, French and Spanish. Model/voice paths, JNI and Rust
 * details are deliberately not exposed.
 */

export type DaymarkVoiceState =
  | 'uninitialized'
  | 'loading'
  | 'ready'
  | 'speaking'
  | 'stopped'
  | 'error';

/**
 * How a speak() request settled. Exactly one of the flags is true. A
 * cancelled utterance must not be reported to the user as a normal finish.
 */
export type DaymarkVoiceOutcome = {
  completed: boolean;
  cancelled: boolean;
};

export interface DaymarkVoicePlugin {
  isAvailable(): Promise<{ available: boolean; reason?: string }>;
  getStatus(): Promise<{ state: DaymarkVoiceState }>;
  /**
   * `text` is always the complete narration. `segments` is an optional TTS-only
   * plan whose concatenation equals `text`; the native side falls back to
   * `text` when segments are missing or do not match.
   *
   * Resolves when playback reaches its natural end (completed) or is stopped
   * by the user/lifecycle (cancelled). Rejects only for a real failure.
   */
  speak(options: { text: string; lang?: string; segments?: string[] }): Promise<DaymarkVoiceOutcome>;
  stop(): Promise<void>;
  isSpeaking(): Promise<{ speaking: boolean }>;
  /** Engine state transitions, used to move the UI from preparing to speaking. */
  addListener(
    eventName: 'stateChanged',
    listener: (event: { state: DaymarkVoiceState }) => void,
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

export const DaymarkVoice = registerPlugin<DaymarkVoicePlugin>('DaymarkVoice', {
  web: () => import('./web').then((m) => new m.DaymarkVoiceWeb()),
});
