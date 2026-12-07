package io.github.sami_gor.daymark.voice;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Recognition locale policy for the Parakeet plugin (pure Java, JVM-tested).
 *
 * <p>Daymark V2.5 supports speech input in English (en-GB), French (fr-FR) and
 * Spanish (es-ES). The bundled recogniser, Parakeet TDT 0.6B v3 through
 * sherpa-onnx, is one multilingual model covering all three. It has no
 * language-conditioning input: the model detects the spoken language itself,
 * and sherpa-onnx exposes no language option for a NeMo transducer. So the
 * selected locale cannot select a different model or force a decode language.
 *
 * <p>What the locale does do, end to end:
 *
 * <ul>
 *   <li>{@code start} validates the requested tag here and rejects an
 *       unsupported one with {@link #LANGUAGE_UNSUPPORTED} instead of
 *       silently decoding;</li>
 *   <li>the session keeps the canonical tag, and the terminal {@code result}
 *       event carries it back as {@code lang}, so the web layer resolves
 *       intents and narrates with the locale the utterance was captured
 *       for, not whatever the interface shows when the decode returns;</li>
 *   <li>a transcript in a script the selected language cannot produce (the
 *       model also covers Cyrillic- and Greek-script languages and is known to
 *       switch language on short utterances) ends the session with
 *       {@link #LANGUAGE_MISMATCH} instead of being delivered as a question.</li>
 * </ul>
 */
public final class RecognitionLocale {

    /** Default for an older web bundle that sends no tag. */
    public static final String DEFAULT_LOCALE = "en-GB";

    /** Canonical recognition locales, matching the web layer's SPEECH_LANGS. */
    public static final List<String> SUPPORTED_LOCALES =
            Collections.unmodifiableList(Arrays.asList("en-GB", "fr-FR", "es-ES"));

    /** The requested tag is not a supported recognition language. */
    public static final String LANGUAGE_UNSUPPORTED = "language-unsupported";

    /** The decoded text is in a script the selected language does not use. */
    public static final String LANGUAGE_MISMATCH = "language-mismatch";

    private RecognitionLocale() {
    }

    /**
     * Canonical recognition locale for a requested tag.
     *
     * @return {@code en-GB}, {@code fr-FR} or {@code es-ES}; {@link #DEFAULT_LOCALE}
     *         for a missing/blank tag; {@code null} for an unsupported language
     */
    public static String canonical(String requested) {
        if (requested == null || requested.trim().isEmpty()) {
            return DEFAULT_LOCALE;
        }
        String base = requested.trim().toLowerCase(Locale.ROOT).split("[-_]", 2)[0];
        switch (base) {
            case "en":
                return "en-GB";
            case "fr":
                return "fr-FR";
            case "es":
                return "es-ES";
            default:
                return null;
        }
    }

    /**
     * True when every letter in the transcript belongs to the script of the
     * selected language. All supported languages are Latin-script; digits,
     * punctuation and whitespace are ignored. A transcript with no letters is
     * not judged here (empty decodes have their own outcome).
     */
    public static boolean transcriptMatchesLocale(String locale, String transcript) {
        if (transcript == null || locale == null) {
            return true;
        }
        int offset = 0;
        while (offset < transcript.length()) {
            int codePoint = transcript.codePointAt(offset);
            offset += Character.charCount(codePoint);
            if (!Character.isLetter(codePoint)) {
                continue;
            }
            if (Character.UnicodeScript.of(codePoint) != Character.UnicodeScript.LATIN) {
                return false;
            }
        }
        return true;
    }
}
