package io.github.sami_gor.daymark.tts;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Pure voice-selection policy for the bundled Kokoro engine.
 *
 * <p>V2.5.0 narration is offline and English-only (owner decision OD-3): the
 * release packages {@code bm_fable} only. The engine is <b>Kokoro</b>
 * (Apache-2.0 runtime and model); it is not Piper. French and Spanish use
 * {@code ff_siwis} and {@code em_alex} respectively, with the MIT-licensed
 * {@code piper-plus-g2p} phonemiser compiled into the native library; those
 * voices and that routing ship in V2.5.1, gated by
 * {@code MULTILINGUAL_NARRATION}. English keeps its existing
 * {@code bm_fable} path and English G2P ownership.
 *
 * <p>{@code MULTILINGUAL_NARRATION} is the build-time capability gate. Both
 * release and debug builds compile it to {@code false} for V2.5.0, so French
 * and Spanish requests are rejected before synthesis instead of failing at
 * runtime for a missing voice. V2.5.1 flips it to {@code true}. Keeping the
 * rules in a plain Java class means JVM tests can pin both configurations
 * without loading the JNI library or an Android context.
 */
public final class NarrationVoicePolicy {

    /** Stable engine identifier for tests and documentation. */
    public static final String ENGINE_NAME = "kokoro";

    public static final String ENGLISH_VOICE = "bm_fable";
    public static final String FRENCH_VOICE = "ff_siwis";
    public static final String SPANISH_VOICE = "em_alex";

    private static final List<String> ENGLISH_ONLY =
            Collections.unmodifiableList(Arrays.asList(ENGLISH_VOICE));
    private static final List<String> MULTILINGUAL =
            Collections.unmodifiableList(Arrays.asList(
                    ENGLISH_VOICE, FRENCH_VOICE, SPANISH_VOICE));

    private NarrationVoicePolicy() {
    }

    /** Locale base tag, or {@code "en"} when the tag is blank. */
    public static String languageBase(String lang) {
        if (lang == null || lang.trim().isEmpty()) {
            return "en";
        }
        return lang.trim().toLowerCase().split("[-_]", 2)[0];
    }

    /** True when the locale has a bundled production voice. */
    public static boolean isSupportedLanguage(String lang) {
        switch (languageBase(lang)) {
            case "en":
            case "fr":
            case "es":
                return true;
            default:
                return false;
        }
    }

    /**
     * Voice for a narration locale.
     *
     * @param multilingualNarration {@code true} in every resource build;
     *                              {@code false} only models the English-only
     *                              rollback configuration.
     * @return the voice name, or {@code null} when this build must not narrate
     *         the locale.
     */
    public static String voiceForLanguage(String lang, boolean multilingualNarration) {
        switch (languageBase(lang)) {
            case "en":
                return ENGLISH_VOICE;
            case "fr":
                return multilingualNarration ? FRENCH_VOICE : null;
            case "es":
                // es-ES is deliberately served by the Latin American seseo
                // voice; the interface locale does not select Castilian /θ/.
                return multilingualNarration ? SPANISH_VOICE : null;
            default:
                return null;
        }
    }

    /**
     * Voices the engine should materialise from its packaged assets.
     *
     * <p>Both production and rollback configurations must ignore any voice
     * file left in the APK that is not selected here.
     */
    public static List<String> packagedVoices(boolean multilingualNarration) {
        return multilingualNarration ? MULTILINGUAL : ENGLISH_ONLY;
    }

    /** True for the French/Spanish voices added by multilingual narration. */
    public static boolean isMultilingualVoice(String voiceName) {
        return FRENCH_VOICE.equals(voiceName) || SPANISH_VOICE.equals(voiceName);
    }
}
