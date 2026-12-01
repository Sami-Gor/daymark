package io.github.sami_gor.daymark.tts;

import java.io.File;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Pinned English espeak-ng data that must be materialised before nativeInit.
 *
 * <p>The data is compiled from the espeak-ng source vendored under
 * {@code android/kokoro-poc/rust/vendor/espeak-rs-sys} and committed as APK
 * assets. Only the six files needed by the bundled British English voice are
 * shipped (824 KiB): phoneme tables, intonation, the English dictionary and
 * the {@code en} language definition. Each copy is size- and SHA-256-pinned so
 * a partial or tampered asset cannot silently degrade English G2P.
 */
final class EspeakDataAssets {

    static final String ASSET_DIRECTORY = "espeak-ng-data";

    static final class PinnedAsset {
        final long bytes;
        final String sha256;

        PinnedAsset(long bytes, String sha256) {
            this.bytes = bytes;
            this.sha256 = sha256;
        }
    }

    private static final Map<String, PinnedAsset> FILES;

    static {
        Map<String, PinnedAsset> files = new LinkedHashMap<>();
        files.put("phondata", new PinnedAsset(
                554_740L, "a0b643b155cb6b12628d9e7865b57d9fca0d35844614f2594a5e009c80c80bb4"));
        files.put("phonindex", new PinnedAsset(
                43_316L, "384e5fa6f714ba5356c58008249b78699c31c1ad044b243068d263fb806b7d73"));
        files.put("phontab", new PinnedAsset(
                58_652L, "1b40690667e1e9aa1ba5e5234773c799e7e72ea751426e5150423d53c3f24fa2"));
        files.put("intonations", new PinnedAsset(
                2_312L, "031a105bf6bb2ebcd73a2c579ccfb42469b27266db0078af65ae298fd3588b21"));
        files.put("en_dict", new PinnedAsset(
                168_204L, "1053f74a34af38abb6fbd64b7838dacbc655a687c48ce1bb663d364a127b05de"));
        files.put("lang/gmw/en", new PinnedAsset(
                140L, "4605d5330801de3641c6e366d15f129ea1f5ffbce8722642aba01ace07ab9c83"));
        FILES = Collections.unmodifiableMap(files);
    }

    static Map<String, PinnedAsset> files() {
        return FILES;
    }

    static File directory(File filesDir) {
        return new File(filesDir, ASSET_DIRECTORY);
    }

    private EspeakDataAssets() {
    }
}