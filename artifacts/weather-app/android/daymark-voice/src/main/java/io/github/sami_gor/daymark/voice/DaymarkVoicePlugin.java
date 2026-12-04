package io.github.sami_gor.daymark.voice;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import io.github.sami_gor.daymark.tts.KokoroLocalTtsEngine;
import io.github.sami_gor.daymark.tts.LocalTtsEngine;

/**
 * Capacitor bridge for the validated on-device Kokoro engine.
 *
 * <p>The web layer only sees availability, status, speak/stop and isSpeaking.
 * Model paths, JNI details and the voice file stay native. The engine object
 * is created at plugin load; libkokoro_jni.so is loaded on the first speak(),
 * off the UI thread.
 *
 * <p>Every speak() promise settles exactly once with an explicit outcome
 * object: {@code completed} for playback that reached its natural end, and
 * {@code cancelled} for a stop, background transition or audio-focus loss.
 * Resolution is never used for "finished" when the utterance was cancelled,
 * because the web layer must not announce a cancelled narration as complete.
 */
@CapacitorPlugin(name = "DaymarkVoice")
public class DaymarkVoicePlugin extends Plugin implements LocalTtsEngine.Listener {

    private static final String TAG = "DaymarkVoice";
    private static final long READY_TIMEOUT_MS = 45_000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private KokoroLocalTtsEngine engine;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean focusHeld;
    private LocalTtsEngine.State state = LocalTtsEngine.State.UNINITIALIZED;
    private String lastFailureReason = "";

    private PluginCall pendingSpeak;
    private String queuedText;
    private String queuedLang;
    private List<String> queuedSegments;
    /** First speak() starts Kokoro. Plugin load must not. */
    private boolean kokoroInitializationStarted;

    private final Runnable readyTimeout = () -> {
        if (pendingSpeak != null && state != LocalTtsEngine.State.READY && state != LocalTtsEngine.State.STOPPED) {
            PluginCall call = pendingSpeak;
            pendingSpeak = null;
            queuedText = null;
            queuedLang = null;
            queuedSegments = null;
            call.reject("engine not ready in time");
        }
    };

    @Override
    public void load() {
        Context context = getContext();
        audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        // Construction starts a worker thread only. libkokoro_jni.so is loaded
        // on the first speak(), so a missing library cannot crash startup.
        engine = new KokoroLocalTtsEngine(context);
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        boolean available = engine != null && state != LocalTtsEngine.State.ERROR;
        result.put("available", available);
        result.put("reason", available ? "" : (lastFailureReason.isEmpty() ? "native-unavailable" : lastFailureReason));
        call.resolve(result);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("state", mapState(state));
        call.resolve(result);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.trim().isEmpty()) {
            call.reject("text is required");
            return;
        }
        String lang = call.getString("lang");
        if (lang == null || lang.trim().isEmpty()) {
            lang = "en-GB";
        }
        if (engine == null || state == LocalTtsEngine.State.ERROR) {
            call.reject(lastFailureReason.isEmpty() ? "native-unavailable" : lastFailureReason);
            return;
        }
        List<String> segments = readSegments(call);
        // Replacing an in-flight utterance cancels it; it never counts as a
        // normal finish for the web layer's previous request.
        settlePendingSpeak(false);
        synchronized (this) {
            if (!kokoroInitializationStarted) {
                kokoroInitializationStarted = true;
                engine.initialize(this);
            }
        }
        if (state == LocalTtsEngine.State.UNINITIALIZED || state == LocalTtsEngine.State.LOADING) {
            // Wait for READY instead of racing initialization.
            queuedText = text;
            queuedLang = lang;
            queuedSegments = segments;
            pendingSpeak = call;
            scheduleReadyTimeout();
            return;
        }
        pendingSpeak = call;
        requestAudioFocus();
        startEngineSpeak(text, lang, segments);
    }

    /**
     * Starts the engine without letting an unexpected runtime failure escape a
     * bridge method. The pending request must settle exactly once; an escaped
     * failure would leave it dangling and settle a later utterance instead.
     */
    private void startEngineSpeak(String text, String lang, List<String> segments) {
        try {
            engine.speak(text, lang, segments);
        } catch (RuntimeException failure) {
            Log.e(TAG, "speak: engine start failed: " + failure.getMessage(), failure);
            abandonAudioFocus();
            failPendingSpeak("native-failed");
        }
    }

    private List<String> readSegments(PluginCall call) {
        JSArray array = call.getArray("segments");
        if (array == null) {
            return null;
        }
        try {
            List<String> segments = new ArrayList<>();
            for (Object item : array.toList()) {
                if (item instanceof String) {
                    segments.add((String) item);
                } else {
                    return null;
                }
            }
            return segments.size() > 1 ? segments : null;
        } catch (Exception failure) {
            Log.w(TAG, "speak: ignoring invalid segments: " + failure.getMessage());
            return null;
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        // Idempotent: repeated stop taps and repeated lifecycle callbacks must
        // not settle the request twice or release audio twice.
        cancelNarration();
        JSObject result = new JSObject();
        result.put("stopped", true);
        call.resolve(result);
    }

    @PluginMethod
    public void isSpeaking(PluginCall call) {
        JSObject result = new JSObject();
        result.put("speaking", engine != null && engine.isSpeaking());
        call.resolve(result);
    }

    /**
     * Stops playback, releases the audio track promptly and settles any pending
     * speak request as cancelled. Safe to call from any number of lifecycle
     * callbacks: every step is idempotent.
     */
    private void cancelNarration() {
        cancelReadyTimeout();
        if (engine != null) {
            // The engine invalidates its worker and stops/releases the track
            // synchronously, so the UI thread never waits for synthesis.
            engine.stop();
        }
        settlePendingSpeak(false);
        abandonAudioFocus();
    }

    @Override
    public void onStateChanged(LocalTtsEngine.State next) {
        if (engine == null) {
            // Late event from a shutdown engine.
            return;
        }
        if ((next == LocalTtsEngine.State.READY || next == LocalTtsEngine.State.STOPPED)
                && engine.isSpeaking()) {
            // A worker from a superseded utterance can deliver its terminal
            // state after the next utterance has already started. The engine
            // reports SPEAKING for the newer attempt, so this event is stale:
            // settling it would finish the new request early, or mark it
            // cancelled while it is still playing.
            state = LocalTtsEngine.State.SPEAKING;
            return;
        }
        state = next;
        JSObject stateEvent = new JSObject();
        stateEvent.put("state", mapState(next));
        notifyListeners("stateChanged", stateEvent);
        if (next == LocalTtsEngine.State.READY && queuedText != null && pendingSpeak != null) {
            String text = queuedText;
            String lang = queuedLang;
            List<String> segments = queuedSegments;
            queuedText = null;
            queuedLang = null;
            queuedSegments = null;
            // The wait for READY is over; a long utterance must not trip the
            // initialization timeout while it is legitimately playing.
            cancelReadyTimeout();
            requestAudioFocus();
            startEngineSpeak(text, lang, segments);
            return;
        }
        if (next == LocalTtsEngine.State.READY) {
            // Natural end of playback (or a recoverable failure that returned
            // to READY): the request completed normally.
            cancelReadyTimeout();
            abandonAudioFocus();
            settlePendingSpeak(true);
        } else if (next == LocalTtsEngine.State.STOPPED) {
            // Playback was cancelled (stop, background, audio focus loss).
            cancelReadyTimeout();
            abandonAudioFocus();
            settlePendingSpeak(false);
        } else if (next == LocalTtsEngine.State.ERROR) {
            if (lastFailureReason.isEmpty()) {
                lastFailureReason = "model-init-failed";
            }
            cancelReadyTimeout();
            abandonAudioFocus();
            failPendingSpeak(lastFailureReason);
        }
    }

    @Override
    public void onError(String message) {
        // The engine reports recoverable synthesis/playback failures as an
        // error followed by READY. Do not pin the plugin in ERROR here, or a
        // failed utterance would make every later utterance impossible.
        lastFailureReason = classifyFailure(message);
        cancelReadyTimeout();
        abandonAudioFocus();
        failPendingSpeak(lastFailureReason);
    }

    /** Stable failure classification shared with the web narration UI. */
    static String classifyFailure(String message) {
        if (message == null) {
            return "native-failed";
        }
        String normalized = message.toLowerCase(Locale.ROOT);
        if (normalized.contains("unsupported narration language")
                || normalized.contains("unsupported-language")) {
            return "unsupported-language";
        }
        if (normalized.contains("integrity")
                || (normalized.contains("asset") && (normalized.contains("invalid")
                || normalized.contains("mismatch")))
                || (normalized.contains("voice") && (normalized.contains("invalid")
                || normalized.contains("missing") || normalized.contains("mismatch")))) {
            return "voice-asset-invalid";
        }
        if (normalized.contains("playback") || normalized.contains("audiotrack")) {
            return "playback-failed";
        }
        if (normalized.contains("synthesis") || normalized.contains("no audio")) {
            return "synthesis-failed";
        }
        if (normalized.contains("initializ")
                || normalized.contains("model load")
                || normalized.contains("model missing")
                || normalized.contains("engine not ready")
                || normalized.contains("engine unavailable")) {
            return "model-init-failed";
        }
        return "native-failed";
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // Home/overlay: cancel immediately on the main thread. Repeated pause
        // callbacks are safe because every step is idempotent, and any worker
        // that was still synthesising can no longer start playback.
        cancelNarration();
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        cancelNarration();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        cancelReadyTimeout();
        cancelNarration();
        if (engine != null) {
            engine.shutdown();
            engine = null;
        }
        state = LocalTtsEngine.State.UNINITIALIZED;
    }

    private void scheduleReadyTimeout() {
        cancelReadyTimeout();
        mainHandler.postDelayed(readyTimeout, READY_TIMEOUT_MS);
    }

    private void cancelReadyTimeout() {
        mainHandler.removeCallbacks(readyTimeout);
    }

    /**
     * Settles the pending speak request exactly once.
     *
     * @param completed true only for playback that reached its natural end
     */
    private void settlePendingSpeak(boolean completed) {
        PluginCall call = pendingSpeak;
        pendingSpeak = null;
        queuedText = null;
        queuedLang = null;
        queuedSegments = null;
        if (call == null) {
            return;
        }
        JSObject result = new JSObject();
        result.put("completed", completed);
        result.put("cancelled", !completed);
        call.resolve(result);
    }

    private void failPendingSpeak(String message) {
        PluginCall call = pendingSpeak;
        pendingSpeak = null;
        queuedText = null;
        queuedLang = null;
        queuedSegments = null;
        if (call != null) {
            call.reject(message);
        }
    }

    private void requestAudioFocus() {
        if (focusHeld || audioManager == null) {
            return;
        }
        AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
        int result;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(attributes)
                    .setOnAudioFocusChangeListener(this::onAudioFocusChange)
                    .build();
            result = audioManager.requestAudioFocus(focusRequest);
        } else {
            result = audioManager.requestAudioFocus(this::onAudioFocusChange, AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
        }
        focusHeld = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        if (!focusHeld) {
            Log.w(TAG, "audio focus not granted; speaking anyway");
        }
    }

    private void abandonAudioFocus() {
        if (!focusHeld || audioManager == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
        } else {
            audioManager.abandonAudioFocus(this::onAudioFocusChange);
        }
        focusHeld = false;
    }

    private void onAudioFocusChange(int change) {
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            focusHeld = false;
            cancelNarration();
        } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
            focusHeld = true;
        }
    }

    private static String mapState(LocalTtsEngine.State value) {
        switch (value) {
            case LOADING:
                return "loading";
            case READY:
                return "ready";
            case SPEAKING:
                return "speaking";
            case STOPPED:
                return "stopped";
            case ERROR:
                return "error";
            case UNINITIALIZED:
            default:
                return "uninitialized";
        }
    }
}
