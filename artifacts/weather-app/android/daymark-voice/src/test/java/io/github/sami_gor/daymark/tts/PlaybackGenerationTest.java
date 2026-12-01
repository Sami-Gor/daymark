package io.github.sami_gor.daymark.tts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

public class PlaybackGenerationTest {

    @Test
    public void onlyTheNewestStartIsCurrent() {
        PlaybackGeneration generation = new PlaybackGeneration();
        int first = generation.begin();
        assertTrue(generation.isCurrent(first));

        int second = generation.begin();
        assertFalse(generation.isCurrent(first));
        assertTrue(generation.isCurrent(second));
    }

    @Test
    public void stopInvalidatesTheCurrentSession() {
        PlaybackGeneration generation = new PlaybackGeneration();
        int current = generation.begin();
        generation.invalidate();

        assertFalse(generation.isCurrent(current));
        int next = generation.begin();
        assertTrue(generation.isCurrent(next));
        assertFalse(generation.isCurrent(current));
    }

    @Test
    public void staleWorkersCanNeverBecomeCurrentAgain() {
        PlaybackGeneration generation = new PlaybackGeneration();
        int stale = generation.begin();
        generation.begin();
        generation.invalidate();
        generation.begin();

        assertFalse(generation.isCurrent(stale));
    }

    /**
     * Backgrounding the app during synthesis: the worker unwinds and must not
     * publish a natural finish for the attempt the stop invalidated.
     */
    @Test
    public void aCancelledAttemptCannotPublishItsTerminalState() {
        PlaybackGeneration generation = new PlaybackGeneration();
        int attempt = generation.begin();
        generation.invalidate();

        AtomicBoolean published = new AtomicBoolean();
        assertFalse(generation.publishIfCurrent(attempt, () -> published.set(true)));
        assertFalse("a stop must never be followed by a late completion", published.get());
    }

    /**
     * Repeated narration: the previous worker may finish while the next
     * utterance is already synthesising, so its completion must be dropped
     * rather than overwriting the newer attempt's state.
     */
    @Test
    public void aSupersededAttemptCannotPublishItsTerminalState() {
        PlaybackGeneration generation = new PlaybackGeneration();
        int first = generation.begin();
        int second = generation.begin();
        AtomicInteger publications = new AtomicInteger();

        assertFalse(generation.publishIfCurrent(first, publications::incrementAndGet));
        assertEquals(0, publications.get());

        assertTrue(generation.publishIfCurrent(second, publications::incrementAndGet));
        assertEquals(1, publications.get());
    }

    @Test
    public void publishingDoesNotInvalidateTheCurrentAttempt() {
        PlaybackGeneration generation = new PlaybackGeneration();
        int attempt = generation.begin();
        AtomicInteger publications = new AtomicInteger();

        assertTrue(generation.publishIfCurrent(attempt, publications::incrementAndGet));
        assertTrue(generation.publishIfCurrent(attempt, publications::incrementAndGet));
        assertEquals(2, publications.get());
    }
}
