package io.github.sami_gor.daymark.tts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.fail;

import org.junit.Test;

/**
 * The JVM has no libkokoro_jni.so. Loading the engine class, and asking it to
 * load the library the way the first speak() does, must not throw.
 */
public class KokoroLibraryLoadTest {

    @Test
    public void classLoadDoesNotTouchTheNativeLibrary() {
        try {
            Class<?> engine = Class.forName(
                    "io.github.sami_gor.daymark.tts.KokoroLocalTtsEngine");
            assertNotNull(engine);
        } catch (ClassNotFoundException failure) {
            fail("engine class missing: " + failure);
        } catch (ExceptionInInitializerError failure) {
            fail("static initialiser crashed: " + failure.getCause());
        }
    }

    @Test
    public void missingLibraryIsContained() {
        String first;
        try {
            first = KokoroLocalTtsEngine.ensureKokoroLibrary();
        } catch (UnsatisfiedLinkError failure) {
            fail("UnsatisfiedLinkError escaped: " + failure.getMessage());
            return;
        } catch (Throwable failure) {
            fail("library load escaped: " + failure);
            return;
        }
        assertNotNull(first);
        assertEquals("kokoro_jni unavailable", first);
        assertFalse(KokoroLocalTtsEngine.isKokoroLibraryLoaded());

        String second = KokoroLocalTtsEngine.ensureKokoroLibrary();
        assertEquals(first, second);
    }
}
