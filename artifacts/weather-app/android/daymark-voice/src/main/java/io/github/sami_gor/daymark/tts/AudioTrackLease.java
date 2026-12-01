package io.github.sami_gor.daymark.tts;

/**
 * Owns at most one playback track for a single narration attempt.
 *
 * <p>Two threads meet here: the engine's synthesis worker writes audio while
 * the main thread may cancel at any moment (app backgrounded, stop tapped,
 * audio focus lost). The lease guarantees three lifecycle properties:
 *
 * <ul>
 *   <li><b>Prompt cancellation.</b> {@link #cancel()} stops and releases the
 *       track immediately; it never waits for a blocked {@code write()} or for
 *       the synthesis worker to unwind.</li>
 *   <li><b>Exactly-once release.</b> The underlying track is stopped and
 *       released once, no matter how many cancel/finally paths run or how they
 *       interleave.</li>
 *   <li><b>No late playback.</b> After cancellation no new track can start, so
 *       a worker that was still synthesising when the app was backgrounded
 *       cannot begin audible playback later.</li>
 * </ul>
 *
 * <p>The class is deliberately free of Android imports so these properties are
 * covered by plain JVM unit tests.
 */
final class AudioTrackLease {

    /** Minimal surface of an audio output track, implemented by the engine. */
    interface Track {
        void play();

        int write(short[] buffer, int offset, int count);

        int playbackHeadPosition();

        void pause();

        void flush();

        void stopPlayback();

        void release();
    }

    interface TrackFactory {
        Track create();
    }

    private final Object lock = new Object();
    private Track track;
    private boolean cancelled;
    private boolean closed;

    /**
     * Creates and starts a track unless the lease is already cancelled or
     * closed. A track created by a losing race is released without ever being
     * played, so cancellation cannot be followed by late audio.
     *
     * @return true when the track was registered and started
     */
    boolean start(TrackFactory factory) {
        Track candidate = factory.create();
        synchronized (lock) {
            if (cancelled || closed) {
                releaseTrack(candidate);
                return false;
            }
            try {
                candidate.play();
            } catch (RuntimeException failure) {
                closed = true;
                releaseTrack(candidate);
                throw failure;
            }
            track = candidate;
            return true;
        }
    }

    /**
     * Writes one chunk. Returns -1 when the lease has already been released so
     * the worker loop can exit instead of writing into a dead track.
     */
    int write(short[] buffer, int offset, int count) {
        Track current;
        synchronized (lock) {
            current = track;
            if (current == null || closed) {
                return -1;
            }
        }
        return current.write(buffer, offset, count);
    }

    /** Playback head in frames, or 0 once the track is gone. */
    int playbackHeadPosition() {
        Track current;
        synchronized (lock) {
            current = track;
        }
        if (current == null) {
            return 0;
        }
        try {
            return current.playbackHeadPosition();
        } catch (RuntimeException gone) {
            // The track was released by a concurrent cancel.
            return 0;
        }
    }

    boolean isCancelled() {
        synchronized (lock) {
            return cancelled;
        }
    }

    /**
     * Cancels the attempt and releases its track immediately. Idempotent:
     * repeated lifecycle callbacks cannot release the same track twice.
     */
    void cancel() {
        Track toRelease;
        synchronized (lock) {
            if (cancelled) {
                return;
            }
            cancelled = true;
            toRelease = track;
            track = null;
            closed = true;
        }
        if (toRelease != null) {
            releaseTrack(toRelease);
        }
    }

    /** Releases the track from the worker's cleanup path. Idempotent. */
    void release() {
        Track toRelease;
        synchronized (lock) {
            if (closed) {
                return;
            }
            closed = true;
            toRelease = track;
            track = null;
        }
        if (toRelease != null) {
            releaseTrack(toRelease);
        }
    }

    /**
     * Silences and releases a track, swallowing the IllegalStateException that
     * a concurrently cancelled or already-released track reports.
     */
    private static void releaseTrack(Track track) {
        try {
            track.pause();
        } catch (RuntimeException ignored) {
            // Already stopped or released.
        }
        try {
            track.flush();
        } catch (RuntimeException ignored) {
            // Already stopped or released.
        }
        try {
            track.stopPlayback();
        } catch (RuntimeException ignored) {
            // Already stopped or released.
        }
        try {
            track.release();
        } catch (RuntimeException ignored) {
            // Already released.
        }
    }
}
