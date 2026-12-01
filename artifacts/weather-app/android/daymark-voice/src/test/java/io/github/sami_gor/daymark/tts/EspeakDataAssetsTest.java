package io.github.sami_gor.daymark.tts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.util.Map;

import org.junit.Test;

/**
 * Guards the compiled espeak-ng data that the Android engine copies into
 * filesDir before nativeInit. A missing, truncated or tampered file would
 * otherwise fail at runtime instead of in CI.
 */
public class EspeakDataAssetsTest {

    private static File assetsDirectory() {
        File relative = new File("src/main/assets/espeak-ng-data");
        if (relative.isDirectory()) {
            return relative;
        }
        for (File parent = new File(System.getProperty("user.dir"));
                parent != null;
                parent = parent.getParentFile()) {
            File candidate = new File(parent, "src/main/assets/espeak-ng-data");
            if (candidate.isDirectory()) {
                return candidate;
            }
        }
        return relative;
    }

    @Test
    public void shipsExactlyTheEnglishFallbackFiles() {
        Map<String, EspeakDataAssets.PinnedAsset> files = EspeakDataAssets.files();
        assertEquals(6, files.size());
        assertTrue(files.containsKey("phondata"));
        assertTrue(files.containsKey("phonindex"));
        assertTrue(files.containsKey("phontab"));
        assertTrue(files.containsKey("intonations"));
        assertTrue(files.containsKey("en_dict"));
        assertTrue(files.containsKey("lang/gmw/en"));
    }

    @Test
    public void packagedFilesMatchPinnedSizeAndDigest() throws Exception {
        File directory = assetsDirectory();
        assertTrue("missing packaged espeak-ng-data at " + directory, directory.isDirectory());
        for (Map.Entry<String, EspeakDataAssets.PinnedAsset> entry
                : EspeakDataAssets.files().entrySet()) {
            File file = new File(directory, entry.getKey());
            EspeakDataAssets.PinnedAsset pin = entry.getValue();
            assertTrue("missing " + file, file.isFile());
            assertEquals("size of " + file, pin.bytes, file.length());
            assertEquals("sha256 of " + file, pin.sha256, KokoroAssetIntegrity.sha256(file));
        }
    }

    @Test
    public void materialisesUnderTheEspeakNgDataDirectory() {
        File filesDir = new File("/tmp/daymark-files");
        assertEquals(new File(filesDir, "espeak-ng-data"), EspeakDataAssets.directory(filesDir));
    }
}