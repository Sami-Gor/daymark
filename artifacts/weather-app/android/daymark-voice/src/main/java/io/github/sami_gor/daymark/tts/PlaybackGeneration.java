package io.github.sami_gor.daymark.tts;

import java.util.concurrent.atomic.AtomicInteger;

/**
 * Monotonic token for one narration session.
 *
 * <p>Every start supersedes the previous token, and stop invalidates the
 * current token. A worker that was already synthesising can finish its native
 * call, but it must not publish a completion, create a new AudioTrack, or
 * overwrite the state of the newer session.
 *
 * <p>{@link #publishIfCurrent(int, Runnable)} is the only safe way for a
 * worker to publish its terminal state. The generation check and the
 * publication run under the same lock that orders
 * {@link #begin()} and {@link #invalidate()}, so a worker that finished just
 * as the app was backgrounded (or a new utterance started) can never report a
 * stale completion or overwrite the newer attempt's state.
 */
final class PlaybackGeneration {

    private final AtomicInteger value = new AtomicInteger();
    /** Orders begin/invalidate against terminal publication. */
    private final Object publicationLock = new Object();

    int begin() {
        synchronized (publicationLock) {
            return value.incrementAndGet();
        }
    }

    void invalidate() {
        synchronized (publicationLock) {
            value.incrementAndGet();
        }
    }

    boolean isCurrent(int token) {
        return value.get() == token;
    }

    /**
     * Runs {@code publication} only when {@code token} is still the current
     * attempt, atomically with {@link #begin()} and {@link #invalidate()}.
     *
     * @return true when the publication ran, false when it was superseded
     */
    boolean publishIfCurrent(int token, Runnable publication) {
        synchronized (publicationLock) {
            if (value.get() != token) {
                return false;
            }
            publication.run();
            return true;
        }
    }
}
