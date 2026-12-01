package io.github.sami_gor.daymark.tts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Regression tests for the background-lifecycle AudioTrack bug.
 *
 * <p>Production symptom: Home paused the track, but the synthesis worker stayed
 * blocked in {@code AudioTrack.write()} and the track was only stopped/released
 * about six seconds later, with the segmented log still saying
 * {@code stopped=false}. These tests pin the properties that remove that delay
 * and the late-playback window without needing an Android device.
 */
public class AudioTrackLeaseTest {

    private static final class FakeTrack implements AudioTrackLease.Track {
        final AtomicInteger plays = new AtomicInteger();
        final AtomicInteger writes = new AtomicInteger();
        final AtomicInteger pauses = new AtomicInteger();
        final AtomicInteger flushes = new AtomicInteger();
        final AtomicInteger stops = new AtomicInteger();
        final AtomicInteger releases = new AtomicInteger();
        final CountDownLatch writeEntered = new CountDownLatch(1);
        final CountDownLatch releaseSignal = new CountDownLatch(1);

        @Override
        public void play() {
            plays.incrementAndGet();
        }

        @Override
        public int write(short[] buffer, int offset, int count) {
            writes.incrementAndGet();
            writeEntered.countDown();
            try {
                releaseSignal.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
            return count;
        }

        @Override
        public int playbackHeadPosition() {
            return 0;
        }

        @Override
        public void pause() {
            pauses.incrementAndGet();
        }

        @Override
        public void flush() {
            flushes.incrementAndGet();
        }

        @Override
        public void stopPlayback() {
            stops.incrementAndGet();
        }

        @Override
        public void release() {
            releases.incrementAndGet();
        }
    }

    /**
     * The regression: cancellation must not wait for a blocked write. The real
     * symptom was a six-second delay before stop/release; here the write stays
     * blocked for five seconds unless cancellation ignores it.
     */
    @Test
    public void cancelReleasesPromptlyWhileAWriteIsStillBlocked() throws Exception {
        final AudioTrackLease lease = new AudioTrackLease();
        final FakeTrack track = new FakeTrack();
        assertTrue(lease.start(() -> track));
        assertEquals(1, track.plays.get());

        Thread writer = new Thread(() -> lease.write(new short[8], 0, 8));
        writer.start();
        assertTrue("worker never reached write", track.writeEntered.await(2, TimeUnit.SECONDS));

        long startedAt = System.nanoTime();
        lease.cancel();
        long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt);

        assertTrue("cancel blocked for " + elapsedMs + "ms", elapsedMs < 1500);
        assertTrue(lease.isCancelled());
        assertEquals(1, track.stops.get());
        assertEquals(1, track.releases.get());

        track.releaseSignal.countDown();
        writer.join(2000);
        // The worker's cleanup path runs after the write unwinds; it must not
        // release the track a second time.
        lease.release();
        assertEquals(1, track.releases.get());
    }

    @Test
    public void repeatedCancelsAndCleanupReleaseExactlyOnce() {
        final AudioTrackLease lease = new AudioTrackLease();
        final FakeTrack track = new FakeTrack();
        assertTrue(lease.start(() -> track));

        lease.cancel();
        lease.cancel();
        lease.cancel();
        lease.release();
        lease.release();

        assertEquals(1, track.pauses.get());
        assertEquals(1, track.flushes.get());
        assertEquals(1, track.stops.get());
        assertEquals(1, track.releases.get());
    }

    @Test
    public void normalCompletionReleasesExactlyOnceWithoutPlayingTwice() {
        final AudioTrackLease lease = new AudioTrackLease();
        final FakeTrack track = new FakeTrack();
        assertTrue(lease.start(() -> track));

        lease.release();
        lease.release();

        assertEquals(1, track.plays.get());
        assertEquals(1, track.releases.get());
        assertFalse(lease.isCancelled());
    }

    /** No late playback: once backgrounded, a worker cannot open a track. */
    @Test
    public void cancelBeforeStartPreventsLatePlayback() {
        final AudioTrackLease lease = new AudioTrackLease();
        final FakeTrack track = new FakeTrack();
        lease.cancel();

        assertFalse(lease.start(() -> track));
        assertEquals(0, track.plays.get());
        assertEquals(1, track.releases.get());
    }

    /** Cancellation between track creation and registration also wins. */
    @Test
    public void cancelRacingWithStartNeverStartsPlayback() {
        final AudioTrackLease lease = new AudioTrackLease();
        final FakeTrack track = new FakeTrack();

        boolean started = lease.start(() -> {
            lease.cancel();
            return track;
        });

        assertFalse(started);
        assertEquals(0, track.plays.get());
        assertEquals(1, track.releases.get());
    }

    @Test
    public void writeAfterCancelFailsInsteadOfTouchingADeadTrack() {
        final AudioTrackLease lease = new AudioTrackLease();
        final FakeTrack track = new FakeTrack();
        assertTrue(lease.start(() -> track));
        lease.cancel();

        assertEquals(-1, lease.write(new short[4], 0, 4));
        assertEquals(0, track.writes.get());
        assertEquals(0, lease.playbackHeadPosition());
    }

    @Test
    public void concurrentCancelAndReleaseStillReleaseExactlyOnce() throws Exception {
        for (int round = 0; round < 50; round++) {
            final AudioTrackLease lease = new AudioTrackLease();
            final FakeTrack track = new FakeTrack();
            assertTrue(lease.start(() -> track));

            final CountDownLatch ready = new CountDownLatch(8);
            final CountDownLatch go = new CountDownLatch(1);
            final List<Thread> threads = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                final boolean cancel = i % 2 == 0;
                Thread thread = new Thread(() -> {
                    ready.countDown();
                    try {
                        go.await();
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                    }
                    if (cancel) {
                        lease.cancel();
                    } else {
                        lease.release();
                    }
                });
                threads.add(thread);
                thread.start();
            }
            ready.await();
            go.countDown();
            for (Thread thread : threads) {
                thread.join(2000);
            }

            assertEquals("round " + round, 1, track.releases.get());
            assertEquals("round " + round, 1, track.stops.get());
        }
    }
}
