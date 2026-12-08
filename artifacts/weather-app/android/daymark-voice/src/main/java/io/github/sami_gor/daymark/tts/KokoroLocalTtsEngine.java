package io.github.sami_gor.daymark.tts;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;

import io.github.sami_gor.daymark.voice.BuildConfig;

/**
 * Kokoro (pguso/kokoro) implementation of {@link LocalTtsEngine}.
 *
 * <p>This is the genuine Kokoro engine, not Piper. The 92 MB quantized Kokoro
 * model and, from V2.5.1, the English, French and Latin American Spanish voice
 * packs ship as APK assets (V2.5.0 packages the English voice only); on first initialization they are copied into the app's files
 * directory because Kokoro loads them from paths. Synthesis runs through a
 * minimal Rust JNI bridge (libkokoro_jni.so) with ONNX Runtime statically
 * linked; nothing is downloaded at runtime.
 *
 * <p>English keeps the bm_fable voice and uses GPL-free loqui-g2p (MIT), a
 * misaki-compatible lexicon pipeline with an embedded neural OOV model whose
 * data is compiled into libkokoro_jni.so. No eSpeak source or data ships.
 * French and Spanish use the MIT-licensed piper-plus-g2p 0.5.3 phonemiser and
 * the ff_siwis/em_alex Kokoro voice packs; the engine is Kokoro, not Piper.
 * V2.5.0 compiles {@code MULTILINGUAL_NARRATION = false} in both release and
 * debug, so only the English {@code bm_fable} voice is materialised and French
 * or Spanish narration is rejected before synthesis with an "Unsupported
 * narration language" error. V2.5.1 flips the flag to {@code true} and
 * materialises all three voices.
 */
public final class KokoroLocalTtsEngine implements LocalTtsEngine {

    private static final String TAG = "DaymarkKokoroTts";
    private static final String DEFAULT_VOICE_NAME = NarrationVoicePolicy.ENGLISH_VOICE;
    private static final String LEGACY_VOICE_FILE = "bm_george.bin";
    private static final String MODEL_ASSET = "kokoro/model_quantized.onnx";
    private static final String VOICE_ASSET_PREFIX = "kokoro/";
    private static final int SAMPLE_RATE = 24000;
    private static final float SILENCE_THRESHOLD = 0.004f;
    private static final int FIRST_CHUNK_TRIM_CAP_MS = 300;
    private static final int SEGMENT_LEAD_KEEP_MS = 100;
    private static final int SEGMENT_TRIM_CAP_MS = 600;
    /** Pinned size/digest of the packaged model (also checked by the fetch script). */
    private static final long MODEL_BYTES = 92_361_116L;
    private static final String MODEL_SHA256 =
            "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478";
    private static final long VOICE_BYTES = 522_240L;

    /**
     * Process-wide result of the first voice-triggered load. The library is not
     * loaded from a static initialiser: a missing libkokoro_jni.so must not take
     * down app startup. Null failure and false loaded means voice has not been
     * requested yet.
     */
    private static boolean kokoroLibraryLoaded;
    private static String kokoroLibraryFailure;

    private final Context appContext;
    private final HandlerThread workerThread;
    private final Handler worker;
    private final Handler main;

    private volatile Listener listener;
    private volatile State state = State.UNINITIALIZED;
    private final PlaybackGeneration playbackGeneration = new PlaybackGeneration();
    /**
     * Lease for the newest narration attempt. Replaced on every speak() so a
     * stale worker can never cancel or release a newer attempt's track.
     */
    private volatile AudioTrackLease activeLease;
    private int synthesisCount;

    private native String nativeInit(String modelPath, String voicesPath, String voiceName);
    private native float[] nativeSynth(String text, String lang, String voiceName);
    private native String nativeStreamStart(String text, String lang, String voiceName);
    private native void nativeStreamPush(String text);
    private native void nativeStreamFinish();
    private native float[] nativeStreamNext();
    private native void nativeStreamClear();
    private native void nativeRelease();

    private static String voiceSha256(String voiceName) {
        switch (voiceName) {
            case NarrationVoicePolicy.ENGLISH_VOICE:
                return "f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1";
            case NarrationVoicePolicy.FRENCH_VOICE:
                return "a35f5675ad08948e326ae75fd0ea16ba5d0042e4f76b5f3d1df77d0a48c54861";
            case NarrationVoicePolicy.SPANISH_VOICE:
                return "27809e9eafdcbcfff90a3016c697568676531de2a2c39cee29c96c7bd6b83e95";
            default:
                throw new IllegalArgumentException("Unknown narration voice: " + voiceName);
        }
    }

    public KokoroLocalTtsEngine(Context context) {
        this.appContext = context.getApplicationContext();
        this.workerThread = new HandlerThread("daymark-kokoro-tts");
        this.workerThread.start();
        this.worker = new Handler(workerThread.getLooper());
        this.main = new Handler(Looper.getMainLooper());
    }

    /**
     * Loads {@code libkokoro_jni.so} on the first voice initialization.
     *
     * @return null when the library is ready; otherwise a stable reason and
     *         voice stays unavailable. A missing library does not throw.
     */
    static synchronized String ensureKokoroLibrary() {
        if (kokoroLibraryLoaded) {
            return null;
        }
        if (kokoroLibraryFailure != null) {
            return kokoroLibraryFailure;
        }
        try {
            System.loadLibrary("kokoro_jni");
            kokoroLibraryLoaded = true;
            return null;
        } catch (UnsatisfiedLinkError | SecurityException failure) {
            kokoroLibraryFailure = "kokoro_jni unavailable";
            return kokoroLibraryFailure;
        } catch (Throwable failure) {
            kokoroLibraryFailure = "kokoro_jni unavailable";
            return kokoroLibraryFailure;
        }
    }

    static synchronized boolean isKokoroLibraryLoaded() {
        return kokoroLibraryLoaded;
    }

    @Override
    public void initialize(final Listener newListener) {
        this.listener = newListener;
        setState(State.LOADING);
        worker.post(new Runnable() {
            @Override
            public void run() {
                try {
                    String loadFailure = ensureKokoroLibrary();
                    if (loadFailure != null) {
                        Log.e(TAG, "initialize: " + loadFailure);
                        notifyError("Initialization failed: " + loadFailure);
                        setState(State.ERROR);
                        return;
                    }
                    File legacyVoice = new File(new File(appContext.getFilesDir(), "kokoro"), LEGACY_VOICE_FILE);
                    if (legacyVoice.exists() && legacyVoice.delete()) {
                        Log.i(TAG, "initialize: removed legacy " + LEGACY_VOICE_FILE);
                    }
                    long copyStart = SystemClock.elapsedRealtime();
                    File modelFile = copyAssetIfNeeded(MODEL_ASSET, "model_quantized.onnx", MODEL_BYTES, MODEL_SHA256);
                    File voicesDir = new File(appContext.getFilesDir(), "kokoro");
                    List<String> voices = NarrationVoicePolicy.packagedVoices(
                            BuildConfig.MULTILINGUAL_NARRATION);
                    for (String voice : voices) {
                        copyAssetIfNeeded(
                                VOICE_ASSET_PREFIX + voice + ".bin",
                                voice + ".bin",
                                VOICE_BYTES,
                                voiceSha256(voice));
                    }
                    Log.i(TAG, "initialize: assets ready in " + (SystemClock.elapsedRealtime() - copyStart)
                            + "ms modelBytes=" + modelFile.length()
                            + " voices=" + String.join(",", voices));

                    long start = SystemClock.elapsedRealtime();
                    String error = nativeInit(
                            modelFile.getAbsolutePath(),
                            voicesDir.getAbsolutePath(),
                            DEFAULT_VOICE_NAME);
                    long elapsedMs = SystemClock.elapsedRealtime() - start;
                    if (error != null) {
                        Log.e(TAG, "initialize: failed: " + error);
                        // Notify before the terminal state so the bridge can
                        // preserve the specific asset/model reason for the UI.
                        notifyError("Initialization failed: " + error);
                        setState(State.ERROR);
                        return;
                    }
                    Log.i(TAG, "initialize: model loaded in " + elapsedMs + "ms defaultVoice=" + DEFAULT_VOICE_NAME);
                    setState(State.READY);
                } catch (Throwable failure) {
                    Log.e(TAG, "initialize: failed: " + failure.getMessage(), failure);
                    notifyError("Initialization failed: " + failure.getMessage());
                    setState(State.ERROR);
                }
            }
        });
    }

    public void speak(final String text) {
        speak(text, "en-GB", null);
    }

    /**
     * @param lang locale used for voice and phonemisation routing.
     * @param segments optional TTS-only segmentation plan; must concatenate to
     *                 {@code text} exactly, otherwise whole-text synthesis is used.
     */
    @Override
    public void speak(final String text, final String lang, final List<String> segments) {
        if (state != State.READY && state != State.STOPPED) {
            notifyError("engine not ready");
            return;
        }
        final String voice = NarrationVoicePolicy.voiceForLanguage(
                lang, BuildConfig.MULTILINGUAL_NARRATION);
        if (voice == null) {
            notifyError("Unsupported narration language: " + lang);
            return;
        }
        // A new utterance supersedes the previous one. It deliberately does
        // not emit STOPPED: STOPPED belongs to an explicit stop/lifecycle
        // cancellation, and a spurious event here would make the bridge settle
        // the new request as cancelled.
        cancelPlayback();
        final int generation = playbackGeneration.begin();
        final AudioTrackLease lease = new AudioTrackLease();
        activeLease = lease;
        final long callTimeMs = SystemClock.elapsedRealtime();
        setState(State.SPEAKING);
        worker.post(new Runnable() {
            @Override
            public void run() {
                synthesizeAndPlay(text, lang, voice, segments, callTimeMs, generation, lease);
            }
        });
    }

    @Override
    public void stop() {
        final boolean wasSpeaking = state == State.SPEAKING;
        // Cancels the worker and releases the audio track on this thread so
        // the caller never waits for synthesis or a blocked write to unwind.
        cancelPlayback();
        if (wasSpeaking) {
            setState(State.STOPPED);
        }
    }

    /**
     * Invalidates the current attempt and promptly releases its audio track.
     * Every step is idempotent, so repeated lifecycle callbacks are safe.
     */
    private void cancelPlayback() {
        playbackGeneration.invalidate();
        final AudioTrackLease lease = activeLease;
        if (lease != null) {
            lease.cancel();
        }
    }

    @Override
    public boolean isSpeaking() {
        return state == State.SPEAKING;
    }

    @Override
    public void shutdown() {
        stop();
        worker.post(new Runnable() {
            @Override
            public void run() {
                if (!isKokoroLibraryLoaded()) {
                    return;
                }
                try {
                    nativeRelease();
                } catch (Throwable failure) {
                    Log.w(TAG, "shutdown: release failed: " + failure.getMessage());
                }
            }
        });
        workerThread.quitSafely();
        state = State.UNINITIALIZED;
    }

    /**
     * Materialises one packaged Kokoro asset and verifies its pinned digest.
     *
     * <p>An existing file is reused only after its bytes match the pinned
     * SHA-256. Otherwise the asset is copied to a temporary file, synced,
     * verified and renamed into place, so a crash never leaves a partial file at
     * the final path and a same-size tampered file is rejected.
     */
    private File copyAssetIfNeeded(
            String assetPath,
            String fileName,
            long expectedBytes,
            String expectedSha256) throws Exception {
        return copyAssetIfNeeded(
                assetPath,
                new File(new File(appContext.getFilesDir(), "kokoro"), fileName),
                expectedBytes,
                expectedSha256);
    }

    private File copyAssetIfNeeded(
            String assetPath,
            File target,
            long expectedBytes,
            String expectedSha256) throws Exception {
        File directory = target.getParentFile();
        if (directory == null || (!directory.exists() && !directory.mkdirs())) {
            throw new IllegalStateException("Cannot create " + directory);
        }
        if (KokoroAssetIntegrity.matches(target, expectedBytes, expectedSha256)) {
            return target;
        }

        File temp = new File(directory, target.getName() + ".part");
        if (temp.exists() && !temp.delete()) {
            throw new IllegalStateException("Cannot remove stale " + temp);
        }
        java.security.MessageDigest digest = KokoroAssetIntegrity.newSha256();
        long copied = 0L;
        try (InputStream input = appContext.getAssets().open(assetPath);
             FileOutputStream output = new FileOutputStream(temp)) {
            byte[] buffer = new byte[1 << 16];
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (read == 0) {
                    continue;
                }
                output.write(buffer, 0, read);
                digest.update(buffer, 0, read);
                copied += read;
            }
            output.flush();
            output.getFD().sync();
        } catch (Exception copyFailed) {
            temp.delete();
            throw copyFailed;
        }

        String actual = KokoroAssetIntegrity.hex(digest.digest());
        if (copied != expectedBytes || !actual.equals(expectedSha256)) {
            temp.delete();
            throw new IllegalStateException(
                    "Kokoro asset integrity mismatch for " + target.getName()
                            + ": expected " + expectedBytes + " bytes/" + expectedSha256
                            + ", copied " + copied + " bytes/" + actual);
        }
        if (target.exists() && !target.delete()) {
            temp.delete();
            throw new IllegalStateException("Cannot replace " + target);
        }
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new IllegalStateException("Cannot atomically install " + target);
        }
        return target;
    }

    private void synthesizeAndPlay(
            String text,
            String lang,
            String voice,
            List<String> segments,
            long callTimeMs,
            int generation,
            AudioTrackLease lease) {
        if (!isCurrent(generation) || lease.isCancelled()) {
            return;
        }
        final long synthesisNumber = ++synthesisCount;
        boolean useSegments = segments != null && segments.size() > 1 && segmentsMatch(text, segments);
        if (segments != null && !useSegments) {
            Log.w(TAG, "synthesis #" + synthesisNumber + ": segment plan mismatch; using whole-text synthesis");
        }
        String streamError = null;
        try {
            streamError = useSegments
                    ? startSegmentedStream(segments, lang, voice)
                    : startWholeStream(text, lang, voice);
        } catch (Throwable failure) {
            streamError = failure.getMessage();
        }
        if (streamError == null) {
            streamAndPlay(synthesisNumber, callTimeMs, generation, lease);
            return;
        }
        if (!isCurrent(generation) || lease.isCancelled()) {
            return;
        }
        if (useSegments) {
            Log.w(TAG, "stream: unavailable (" + streamError + "); using segmented synthesis/playback");
            playSegmentedSynthesis(segments, lang, voice, callTimeMs, generation, lease);
            return;
        }
        Log.w(TAG, "stream: unavailable (" + streamError + "); falling back to monolithic synth");
        try {
            float[] samples = nativeSynth(text, lang, voice);
            if (!isCurrent(generation) || lease.isCancelled()) {
                return;
            }
            if (samples == null || samples.length == 0) {
                notifyError("Synthesis returned no audio");
                publishReadyIfCurrent(generation);
                return;
            }
            long audioDurationMs = Math.round(samples.length * 1000.0 / SAMPLE_RATE);

            final Listener current = listener;
            if (current != null) {
                final long duration = audioDurationMs;
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        current.onAudioMeasured(0, duration);
                    }
                });
            }

            playSamples(samples, callTimeMs, generation, lease);
        } catch (Throwable failure) {
            Log.e(TAG, "synthesis/playback failed: " + failure.getMessage(), failure);
            if (isCurrent(generation) && !lease.isCancelled()) {
                notifyError("Synthesis failed: " + failure.getMessage());
                publishReadyIfCurrent(generation);
            }
        }
    }


    private void playSegmentedSynthesis(
            List<String> segments,
            String lang,
            String voice,
            long callTimeMs,
            int generation,
            AudioTrackLease lease) {
        short[] chunk = new short[2048];
        long totalSamples = 0;
        boolean firstWrite = true;
        try {
            if (!lease.start(this::openTrack)) {
                Log.i(TAG, "playback: segmented cancelled before the first track was opened");
                return;
            }
            for (String segment : segments) {
                if (!isCurrent(generation) || lease.isCancelled()) {
                    return;
                }
                float[] samples = nativeSynth(segment, lang, voice);
                if (samples == null || samples.length == 0) {
                    throw new IllegalStateException("Segmented synthesis returned no audio");
                }
                int leadSilence = leadingSilenceSamples(samples);
                int skipSamples = trimLeadingSilence(leadSilence, firstWrite);
                totalSamples += samples.length - skipSamples;
                for (int offset = skipSamples;
                        offset < samples.length && isCurrent(generation) && !lease.isCancelled();
                        offset += chunk.length) {
                    int count = Math.min(chunk.length, samples.length - offset);
                    for (int i = 0; i < count; i++) {
                        float value = Math.max(-1f, Math.min(1f, samples[offset + i]));
                        chunk[i] = (short) (value * 32767f);
                    }
                    int written = lease.write(chunk, 0, count);
                    if (written < 0) {
                        throw new IllegalStateException("AudioTrack.write failed: " + written);
                    }
                    if (firstWrite) {
                        firstWrite = false;
                        Log.i(TAG, "playback: first segmented audio buffer written "
                                + (SystemClock.elapsedRealtime() - callTimeMs) + "ms after speak()");
                    }
                }
            }
            if (totalSamples == 0) {
                notifyError("Synthesis returned no audio");
                return;
            }
            final Listener current = listener;
            if (current != null) {
                final long duration = Math.round(totalSamples * 1000.0 / SAMPLE_RATE);
                main.post(() -> current.onAudioMeasured(0, duration));
            }
            if (isCurrent(generation) && !lease.isCancelled()) {
                waitForPlaybackEnd(lease, totalSamples, generation);
            }
        } catch (Throwable failure) {
            Log.e(TAG, "segmented playback failed: " + failure.getMessage(), failure);
            if (isCurrent(generation) && !lease.isCancelled()) {
                notifyError("Synthesis failed: " + failure.getMessage());
            }
        } finally {
            // The completion state is derived here, not from an early-return
            // path, so a cancelled segmented run is never logged or reported
            // as a normal finish.
            final boolean stopped = !isCurrent(generation) || lease.isCancelled();
            lease.release();
            if (!stopped) {
                publishReadyIfCurrent(generation);
            }
            Log.i(TAG, "playback: segmented finished stopped=" + stopped
                    + " cancelled=" + lease.isCancelled()
                    + " segments=" + segments.size());
        }
    }

    private static boolean segmentsMatch(String text, List<String> segments) {
        StringBuilder joined = new StringBuilder(text.length());
        for (String segment : segments) {
            joined.append(segment);
        }
        return text.equals(joined.toString());
    }

    private String startWholeStream(String text, String lang, String voice) {
        String error = nativeStreamStart(text, lang, voice);
        if (error == null) {
            nativeStreamFinish();
        }
        return error;
    }

    private String startSegmentedStream(List<String> segments, String lang, String voice) {
        String error = nativeStreamStart(segments.get(0), lang, voice);
        if (error != null) {
            return error;
        }
        for (int i = 1; i < segments.size(); i++) {
            nativeStreamPush(segments.get(i));
        }
        nativeStreamFinish();
        return null;
    }

    private void streamAndPlay(long synthesisNumber, long callTimeMs, int generation, AudioTrackLease lease) {
        if (!isCurrent(generation) || lease.isCancelled()) {
            // A stream was already started for this attempt; clear it so the
            // cancelled attempt cannot leak native state into the next one.
            try {
                nativeStreamClear();
            } catch (Throwable ignored) {
                // Instrumentation only.
            }
            return;
        }
        short[] chunk = new short[2048];
        long totalSamples = 0;
        int chunks = 0;
        try {
            if (!lease.start(this::openTrack)) {
                Log.i(TAG, "playback: stream cancelled before the first track was opened");
                return;
            }

            boolean firstWrite = true;
            while (isCurrent(generation) && !lease.isCancelled()) {
                float[] samples = nativeStreamNext();
                if (samples == null) {
                    break;
                }
                if (samples.length == 0) {
                    continue;
                }
                chunks++;
                int leadSilence = leadingSilenceSamples(samples);
                int skipSamples = trimLeadingSilence(leadSilence, chunks == 1);
                totalSamples += samples.length - skipSamples;
                for (int offset = skipSamples;
                        offset < samples.length && isCurrent(generation) && !lease.isCancelled();
                        offset += chunk.length) {
                    int count = Math.min(chunk.length, samples.length - offset);
                    for (int i = 0; i < count; i++) {
                        float value = Math.max(-1f, Math.min(1f, samples[offset + i]));
                        chunk[i] = (short) (value * 32767f);
                    }
                    int written = lease.write(chunk, 0, count);
                    if (written < 0) {
                        throw new IllegalStateException("AudioTrack.write failed: " + written);
                    }
                    if (firstWrite) {
                        firstWrite = false;
                        Log.i(TAG, "playback: first audio buffer written "
                                + (SystemClock.elapsedRealtime() - callTimeMs) + "ms after speak()");
                    }
                }
            }

            if (chunks == 0) {
                if (isCurrent(generation) && !lease.isCancelled()) {
                    notifyError("Synthesis returned no audio");
                }
                return;
            }
            long audioDurationMs = Math.round(totalSamples * 1000.0 / SAMPLE_RATE);

            final Listener current = listener;
            if (current != null) {
                final long duration = audioDurationMs;
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        current.onAudioMeasured(0, duration);
                    }
                });
            }

            if (isCurrent(generation) && !lease.isCancelled()) {
                waitForPlaybackEnd(lease, totalSamples, generation);
            }
        } catch (Throwable failure) {
            Log.e(TAG, "stream playback failed: " + failure.getMessage(), failure);
            if (isCurrent(generation) && !lease.isCancelled()) {
                notifyError("Synthesis failed: " + failure.getMessage());
            }
        } finally {
            try {
                nativeStreamClear();
            } catch (Throwable ignored) {
                // Instrumentation only.
            }
            final boolean stopped = !isCurrent(generation) || lease.isCancelled();
            lease.release();
            if (!stopped) {
                publishReadyIfCurrent(generation);
            }
            Log.i(TAG, "playback: finished stopped=" + stopped
                    + " cancelled=" + lease.isCancelled()
                    + " synthesis=" + synthesisNumber + " streamChunks=" + chunks);
        }
    }

    private static int msToSamples(int milliseconds) {
        return milliseconds * SAMPLE_RATE / 1000;
    }

    private static int leadingSilenceSamples(float[] samples) {
        int count = 0;
        while (count < samples.length && Math.abs(samples[count]) < SILENCE_THRESHOLD) {
            count++;
        }
        return count;
    }

    /**
     * Removes only excessive leading silence: the first chunk is trimmed up to
     * a short cap so playback starts promptly, later chunks keep a natural lead
     * so clause boundaries do not sound clipped.
     */
    private static int trimLeadingSilence(int leadSilence, boolean firstChunk) {
        if (firstChunk) {
            return Math.min(leadSilence, msToSamples(FIRST_CHUNK_TRIM_CAP_MS));
        }
        int excess = Math.max(0, leadSilence - msToSamples(SEGMENT_LEAD_KEEP_MS));
        return Math.min(excess, msToSamples(SEGMENT_TRIM_CAP_MS));
    }

    private AudioTrack createAudioTrack() {
        int minBufferBytes = AudioTrack.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufferBytes = Math.max(minBufferBytes, 8192);
        return new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build())
                .setAudioFormat(new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(SAMPLE_RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build())
                .setBufferSizeInBytes(bufferBytes)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
    }

    private AudioTrackLease.Track openTrack() {
        return new SystemTrack(createAudioTrack());
    }

    /**
     * Thin adapter over the platform track. All cancellation, waiting and
     * exactly-once release bookkeeping lives in {@link AudioTrackLease}, which
     * is covered by plain JVM tests.
     */
    private static final class SystemTrack implements AudioTrackLease.Track {
        private final AudioTrack track;

        SystemTrack(AudioTrack track) {
            this.track = track;
        }

        @Override
        public void play() {
            track.play();
        }

        @Override
        public int write(short[] buffer, int offset, int count) {
            return track.write(buffer, offset, count);
        }

        @Override
        public int playbackHeadPosition() {
            return track.getPlaybackHeadPosition();
        }

        @Override
        public void pause() {
            if (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) {
                track.pause();
            }
        }

        @Override
        public void flush() {
            track.flush();
        }

        @Override
        public void stopPlayback() {
            track.stop();
        }

        @Override
        public void release() {
            track.release();
        }
    }

    private void waitForPlaybackEnd(AudioTrackLease lease, long totalFrames, int generation) {
        long deadlineMs = SystemClock.elapsedRealtime() + 5000;
        while (isCurrent(generation) && !lease.isCancelled()
                && lease.playbackHeadPosition() < totalFrames
                && SystemClock.elapsedRealtime() < deadlineMs) {
            SystemClock.sleep(20);
        }
    }

    private void playSamples(float[] samples, long callTimeMs, int generation, AudioTrackLease lease) {
        if (!isCurrent(generation) || lease.isCancelled()) {
            return;
        }
        try {
            if (!lease.start(this::openTrack)) {
                Log.i(TAG, "playback: cancelled before the first track was opened");
                return;
            }

            short[] chunk = new short[2048];
            boolean firstWrite = true;
            for (int offset = 0;
                    offset < samples.length && isCurrent(generation) && !lease.isCancelled();
                    offset += chunk.length) {
                int count = Math.min(chunk.length, samples.length - offset);
                for (int i = 0; i < count; i++) {
                    float value = Math.max(-1f, Math.min(1f, samples[offset + i]));
                    chunk[i] = (short) (value * 32767f);
                }
                int written = lease.write(chunk, 0, count);
                if (written < 0) {
                    throw new IllegalStateException("AudioTrack.write failed: " + written);
                }
                if (firstWrite) {
                    firstWrite = false;
                    Log.i(TAG, "playback: first audio buffer written " + (SystemClock.elapsedRealtime() - callTimeMs) + "ms after speak()");
                }
            }
            if (isCurrent(generation) && !lease.isCancelled()) {
                waitForPlaybackEnd(lease, samples.length, generation);
            }
        } catch (Throwable failure) {
            Log.e(TAG, "playback failed: " + failure.getMessage(), failure);
            if (isCurrent(generation) && !lease.isCancelled()) {
                notifyError("Playback failed: " + failure.getMessage());
            }
        } finally {
            final boolean stopped = !isCurrent(generation) || lease.isCancelled();
            lease.release();
            if (!stopped) {
                publishReadyIfCurrent(generation);
            }
            Log.i(TAG, "playback: finished stopped=" + stopped
                    + " cancelled=" + lease.isCancelled());
        }
    }

    private boolean isCurrent(int generation) {
        return playbackGeneration.isCurrent(generation);
    }

    /**
     * Publishes the natural end of an attempt only while that attempt is still
     * the current one. A worker that finished just as the app was backgrounded,
     * or just as a new utterance started, must not overwrite the newer
     * attempt's SPEAKING state nor let the bridge settle the new request early.
     */
    private void publishReadyIfCurrent(int generation) {
        playbackGeneration.publishIfCurrent(generation, () -> setState(State.READY));
    }

    private void setState(final State next) {
        state = next;
        final Listener current = listener;
        if (current != null) {
            main.post(new Runnable() {
                @Override
                public void run() {
                    current.onStateChanged(next);
                }
            });
        }
    }

    private void notifyError(final String message) {
        final Listener current = listener;
        if (current != null) {
            main.post(new Runnable() {
                @Override
                public void run() {
                    current.onError(message);
                }
            });
        }
    }
}