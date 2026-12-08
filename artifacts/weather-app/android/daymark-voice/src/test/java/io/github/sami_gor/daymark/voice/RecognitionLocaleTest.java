package io.github.sami_gor.daymark.voice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;

/** JVM tests for the recognition locale policy (F1). */
public class RecognitionLocaleTest {

    @Test
    public void theThreeSupportedLocalesAreCanonical() {
        assertEquals(Arrays.asList("en-GB", "fr-FR", "es-ES"), RecognitionLocale.SUPPORTED_LOCALES);
        for (String locale : RecognitionLocale.SUPPORTED_LOCALES) {
            assertEquals(locale, RecognitionLocale.canonical(locale));
        }
    }

    @Test
    public void languageTagsMapToTheirSupportedLocale() {
        assertEquals("en-GB", RecognitionLocale.canonical("en"));
        assertEquals("en-GB", RecognitionLocale.canonical("en_US"));
        assertEquals("fr-FR", RecognitionLocale.canonical(" FR-ca "));
        assertEquals("es-ES", RecognitionLocale.canonical("es-419"));
    }

    @Test
    public void aMissingTagKeepsTheLegacyEnglishDefault() {
        assertEquals("en-GB", RecognitionLocale.canonical(null));
        assertEquals("en-GB", RecognitionLocale.canonical("  "));
    }

    @Test
    public void unsupportedLanguagesAreRejectedNotDecoded() {
        assertNull(RecognitionLocale.canonical("de-DE"));
        assertNull(RecognitionLocale.canonical("ru"));
        assertNull(RecognitionLocale.canonical("english"));
    }

    @Test
    public void latinTranscriptsMatchEverySupportedLocale() {
        assertTrue(RecognitionLocale.transcriptMatchesLocale("en-GB", "Will it rain today?"));
        assertTrue(RecognitionLocale.transcriptMatchesLocale("fr-FR", "Quelle est la qualité de l'air ? 25 °C, 15 km/h"));
        assertTrue(RecognitionLocale.transcriptMatchesLocale("es-ES", "¿Hará calor mañana? Ñandú, pingüino"));
    }

    @Test
    public void wrongScriptTranscriptsDoNotMatch() {
        assertFalse(RecognitionLocale.transcriptMatchesLocale("fr-FR", "Будет ли дождь"));
        assertFalse(RecognitionLocale.transcriptMatchesLocale("es-ES", "Θα βρέξει αύριο"));
        assertFalse(RecognitionLocale.transcriptMatchesLocale("en-GB", "rain дождь"));
    }

    @Test
    public void textWithoutLettersIsNotJudged() {
        assertTrue(RecognitionLocale.transcriptMatchesLocale("en-GB", "25 %"));
        assertTrue(RecognitionLocale.transcriptMatchesLocale("en-GB", null));
    }
}
