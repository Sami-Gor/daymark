/*
 * Narration lifecycle state, independent from React and Capacitor.
 *
 * Android can report the same lifecycle transition more than once: Home
 * produces both an `appStateChange(false)` and a `pause` event, the Activity
 * can pause again behind a permission dialog, and a user stop can race the
 * native stop that already happened in `onPause`. The controller makes the
 * transition idempotent: exactly one cancellation is propagated per active
 * utterance, and repetition cannot turn a cancelled narration into a
 * completion or start late playback.
 */

export type SpeechLifecycleHandlers = {
  /** Invalidate the router session and ask the native engine to stop. */
  stop: () => void;
  /** Move the UI to idle without announcing completion or failure. */
  onCancelled: () => void;
};

export type SpeechLifecycle = {
  /** A narration request was accepted and is now in flight. */
  begin: () => void;
  /** The narration reached a terminal state (completion, cancellation, error). */
  complete: () => void;
  /** Explicit stop (button, locale change, unmount). Idempotent. */
  cancel: () => void;
  /** Every app-state signal flows through here; duplicates are ignored. */
  handleAppStateChange: (isActive: boolean) => void;
  isActive: () => boolean;
};

export function createSpeechLifecycle(handlers: SpeechLifecycleHandlers): SpeechLifecycle {
  let active = false;
  let backgrounded = false;

  const cancelActive = () => {
    if (!active) return;
    active = false;
    handlers.stop();
    handlers.onCancelled();
  };

  return {
    begin() {
      active = true;
      backgrounded = false;
    },
    complete() {
      active = false;
    },
    cancel() {
      cancelActive();
    },
    handleAppStateChange(isActive) {
      if (isActive) {
        backgrounded = false;
        return;
      }
      if (backgrounded) {
        // Repeated pause/appStateChange callbacks for the same transition.
        return;
      }
      backgrounded = true;
      cancelActive();
    },
    isActive() {
      return active;
    },
  };
}
