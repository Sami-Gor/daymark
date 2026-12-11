package io.github.sami_gor.daymark.tts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.List;

import org.junit.Test;

import io.github.sami_gor.daymark.voice.BuildConfig;

/**
 * Plain JVM coverage for {@link NarrationVoicePolicy}.
 *
 * <p>Both production and debug builds compile
 * {@code MULTILINGUAL_NARRATION = false} for V2.5.0, so French and Spanish are
 * capabilities. The {@code false} branch models the English-only rollback
 * configuration and must stay fail-closed. These tests pin both without
 * loading the JNI library or an Android context.
 */
public class NarrationVoicePolicyTest {

    @Test
    public void englishIsAvailableInBothConfigurations() {
        assertEquals("bm_fable",
                NarrationVoicePolicy.voiceForLanguage("en-GB", false));
        assertEquals("bm_fable",
                NarrationVoicePolicy.voiceForLanguage("en-US", true));
    }

    @Test
    public void englishOnlyRollbackRejectsFrenchAndSpanish() {
        assertNull(NarrationVoicePolicy.voiceForLanguage("fr-FR", false));
        assertNull(NarrationVoicePolicy.voiceForLanguage("es-419", false));
        assertNull(NarrationVoicePolicy.voiceForLanguage("fr", false));
        assertNull(NarrationVoicePolicy.voiceForLanguage("es", false));
    }

    @Test
    public void productionConfigurationKeepsFrenchAndSpanish() {
        assertEquals("ff_siwis",
                NarrationVoicePolicy.voiceForLanguage("fr-FR", true));
        assertEquals("ff_siwis",
                NarrationVoicePolicy.voiceForLanguage("fr-CA", true));
        assertEquals("em_alex",
                NarrationVoicePolicy.voiceForLanguage("es-419", true));
        // The es-ES interface locale is served by the Latin American voice.
        assertEquals("em_alex",
                NarrationVoicePolicy.voiceForLanguage("es-ES", true));
    }

    @Test
    public void unsupportedLanguagesAreRejectedInBothConfigurations() {
        for (boolean multilingual : new boolean[] {false, true}) {
            assertNull(NarrationVoicePolicy.voiceForLanguage("de-DE", multilingual));
            assertNull(NarrationVoicePolicy.voiceForLanguage("ja-JP", multilingual));
            assertFalse(NarrationVoicePolicy.isSupportedLanguage("de-DE"));
            assertFalse(NarrationVoicePolicy.isSupportedLanguage("ja-JP"));
        }
    }

    @Test
    public void supportedLanguagesMatchTheProductionVoiceSet() {
        assertTrue(NarrationVoicePolicy.isSupportedLanguage("en-GB"));
        assertTrue(NarrationVoicePolicy.isSupportedLanguage("fr-FR"));
        assertTrue(NarrationVoicePolicy.isSupportedLanguage("es-ES"));
        assertTrue(NarrationVoicePolicy.isSupportedLanguage(null));
    }

    @Test
    public void blankLanguageFallsBackToEnglish() {
        assertEquals("bm_fable", NarrationVoicePolicy.voiceForLanguage("", false));
        assertEquals("bm_fable", NarrationVoicePolicy.voiceForLanguage(null, true));
    }

    @Test
    public void englishOnlyRollbackMaterialisesOnlyTheEnglishVoice() {
        List<String> voices = NarrationVoicePolicy.packagedVoices(false);
        assertEquals(1, voices.size());
        assertEquals("bm_fable", voices.get(0));
        assertFalse(voices.contains("ff_siwis"));
        assertFalse(voices.contains("em_alex"));
    }

    @Test
    public void productionMaterialisesAllThreeVoices() {
        List<String> voices = NarrationVoicePolicy.packagedVoices(true);
        assertEquals(3, voices.size());
        assertTrue(voices.contains("bm_fable"));
        assertTrue(voices.contains("ff_siwis"));
        assertTrue(voices.contains("em_alex"));
    }

    @Test
    public void compiledBuildConfigShipsEnglishOnlyNarration() {
        // V2.5.0 is English-only by owner decision OD-3. The JVM test variant
        // is the same resource configuration the APK is built from; a silent
        // drift back to multilingual narration would fail here.
        assertFalse(BuildConfig.MULTILINGUAL_NARRATION);
    }

    @Test
    public void engineIsIdentifiedAsKokoroNotPiper() {
        assertEquals("kokoro", NarrationVoicePolicy.ENGINE_NAME);
    }

    @Test
    public void multilingualVoicesAreClassified() {
        assertTrue(NarrationVoicePolicy.isMultilingualVoice("ff_siwis"));
        assertTrue(NarrationVoicePolicy.isMultilingualVoice("em_alex"));
        assertFalse(NarrationVoicePolicy.isMultilingualVoice("bm_fable"));
    }

    @Test
    public void languageBaseIsNormalised() {
        assertEquals("en", NarrationVoicePolicy.languageBase(null));
        assertEquals("en", NarrationVoicePolicy.languageBase("   "));
        assertEquals("en", NarrationVoicePolicy.languageBase("EN-gb"));
        assertEquals("fr", NarrationVoicePolicy.languageBase("fr_FR"));
        assertEquals("es", NarrationVoicePolicy.languageBase("es-419"));
    }
}
