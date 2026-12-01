/*
 * Minimal Rust -> JNI bridge for the Kokoro local-TTS proof of concept.
 *
 * Exposes native calls used by KokoroLocalTtsEngine:
 *   nativeInit(modelPath, voicesDir, defaultVoice) -> error string or null
 *   nativeSynth(text, lang, voiceName) -> FloatArray of 24 kHz mono PCM, or null
 *   nativeStreamStart(text, lang, voiceName) -> error string or null
 *   nativeStreamNext() -> next sentence FloatArray, or null when finished
 *   nativeStreamClear() -> drops the active stream
 *   nativeRelease() -> frees the engine
 *
 * Kokoro's KokoroTts::new() loads the model and every <voice>.bin in the
 * voices directory from files inside the app's files directory. English uses
 * Misaki with the bundled in-process espeak-ng OOV fallback (no espeak-ng
 * executable); French and Spanish use the MIT-licensed piper-plus-g2p 0.5.3
 * phonemiser and the explicit PUA-to-Kokoro adapter, so their path does not
 * invoke espeak-ng. Both locales are production capabilities; the engine is
 * Kokoro, not Piper. Everything runs offline. Logs use the Rust `log` crate
 * and are surfaced in logcat under DaymarkKokoroTts.
 */
use futures::StreamExt;
use jni::objects::{JClass, JString};
use jni::sys::{jfloatArray, jstring};
use jni::JNIEnv;
use kokoro_en::{KokoroTts, SynthSink, SynthStream, Voice};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;
use tokio::runtime::Runtime;

pub mod piper_g2p;

use piper_g2p::{phonemize, PIPER_PLUS_G2P_VERSION};

const LOG_TAG: &str = "DaymarkKokoroTts";
const SAMPLE_RATE: usize = 24000;

#[derive(Clone, Copy)]
enum NarrationLang {
    English,
    French,
    Spanish,
}

impl NarrationLang {
    fn parse(lang: &str) -> Result<Self, String> {
        let base = lang.trim().to_lowercase();
        let base = base.split(['-', '_']).next().unwrap_or("");
        match base {
            "en" => Ok(Self::English),
            "fr" => Ok(Self::French),
            "es" => Ok(Self::Spanish),
            _ => Err(format!("unsupported narration language: {lang}")),
        }
    }

    fn is_english(self) -> bool {
        matches!(self, Self::English)
    }
}

struct Engine {
    runtime: Arc<Runtime>,
    tts: Arc<KokoroTts>,
    voice: String,
}

struct StreamSession {
    sink: Option<SynthSink<String>>,
    stream: SynthStream,
}

static ENGINE: OnceLock<Mutex<Option<Engine>>> = OnceLock::new();
static STREAM: OnceLock<Mutex<Option<StreamSession>>> = OnceLock::new();

fn engine_slot() -> &'static Mutex<Option<Engine>> {
    ENGINE.get_or_init(|| Mutex::new(None))
}

fn stream_slot() -> &'static Mutex<Option<StreamSession>> {
    STREAM.get_or_init(|| Mutex::new(None))
}

fn engine_handles() -> Option<(Arc<Runtime>, Arc<KokoroTts>, String)> {
    let slot = engine_slot().lock().unwrap();
    slot.as_ref()
        .map(|engine| (engine.runtime.clone(), engine.tts.clone(), engine.voice.clone()))
}

fn to_jstring(env: &mut JNIEnv, value: &str) -> jstring {
    match env.new_string(value) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeInit(
    mut env: JNIEnv,
    _class: JClass,
    model_path: JString,
    voices_path: JString,
    voice_name: JString,
) -> jstring {
    android_logger::init_once(
        android_logger::Config::default()
            .with_max_level(log::LevelFilter::Info)
            .with_tag(LOG_TAG),
    );

    let model = match env.get_string(&model_path) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return to_jstring(&mut env, "model path unavailable"),
    };
    let voices_dir = match env.get_string(&voices_path) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return to_jstring(&mut env, "voices path unavailable"),
    };
    let voice = match env.get_string(&voice_name) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return to_jstring(&mut env, "voice name unavailable"),
    };

    // English OOV G2P is the in-process espeak-ng linked through
    // misaki-rs/espeak-rs (kokoro-en feature "g2p-espeak"). No espeak-ng
    // executable ships in the APK, so keep the subprocess paths off.
    std::env::set_var("KOKORO_ESPEAK_NG", "0");
    std::env::set_var("KOKORO_G2P_SEGMENT_ESPEAK", "0");
    // Fail closed instead of silently degrading to letter-spelled Misaki
    // output when the bundled backend or its data is missing.
    std::env::set_var("KOKORO_G2P_REQUIRE_ESPEAK", "1");
    // bm_fable is British English; keep Misaki and the espeak-ng fallback on
    // the matching "en"/en-gb voice so the packaged en dictionary is used.
    std::env::set_var("KOKORO_G2P_LANG", "b");
    // espeak-rs resolves <root>/espeak-ng-data. The production engine passes
    // filesDir/kokoro (a directory), so the data root is filesDir; the legacy
    // rollback engine passes a single voice file, so walk up to filesDir.
    let voices_path = std::path::Path::new(&voices_dir);
    let espeak_data_root = if voices_path.is_dir() {
        voices_path.parent().unwrap_or(voices_path).to_path_buf()
    } else {
        voices_path
            .parent()
            .and_then(std::path::Path::parent)
            .unwrap_or(voices_path)
            .to_path_buf()
    };
    std::env::set_var("PIPER_ESPEAKNG_DATA_DIRECTORY", &espeak_data_root);

    let runtime = match tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() {
        Ok(value) => value,
        Err(error) => return to_jstring(&mut env, &format!("tokio runtime failed: {error}")),
    };

    log::info!(
        "initialize: piper-plus-g2p={} pua_compat={} voicesDir={} espeakDataRoot={}",
        PIPER_PLUS_G2P_VERSION,
        piper_g2p::PUA_COMPAT_VERSION,
        voices_dir,
        espeak_data_root.display()
    );

    match kokoro_en::g2p_espeak_capability() {
        kokoro_en::G2pEspeakCapability::KokoroJsParity => {
            log::info!("G2P: bundled espeak-ng available (Kokoro.js parity)");
        }
        kokoro_en::G2pEspeakCapability::DegradedMisakiOnly => {
            log::error!("G2P: degraded Misaki-only mode; bundled espeak-ng is unavailable");
            return to_jstring(&mut env, "espeak-ng G2P backend unavailable");
        }
    }

    // Prove the packaged espeak-ng-data loads and can phonemize OOV text
    // before the engine reports READY. A missing/invalid data tree must fail
    // initialization rather than silently letter-spelling English words.
    match espeak_rs::text_to_phonemes("Daymark", "en", None, true, false) {
        Ok(phonemes) if !phonemes.is_empty() => {
            log::info!(
                "espeak-ng: ready data={} probe={}",
                espeak_data_root.join("espeak-ng-data").display(),
                phonemes.join(" ")
            );
        }
        Ok(_) => {
            log::error!(
                "espeak-ng probe returned no phonemes; dataRoot={}",
                espeak_data_root.display()
            );
            return to_jstring(&mut env, "espeak-ng G2P probe returned no phonemes");
        }
        Err(error) => {
            log::error!(
                "espeak-ng probe failed: {error}; dataRoot={}",
                espeak_data_root.display()
            );
            return to_jstring(&mut env, &format!("espeak-ng G2P unavailable: {error}"));
        }
    }

    let tts = match runtime.block_on(KokoroTts::new(&model, &voices_dir)) {
        Ok(value) => value,
        Err(error) => {
            log::error!("model load failed: {error}");
            return to_jstring(&mut env, &format!("model load failed: {error}"));
        }
    };

    let mut slot = engine_slot().lock().unwrap();
    *slot = Some(Engine {
        runtime: Arc::new(runtime),
        tts: Arc::new(tts),
        voice,
    });
    std::ptr::null_mut()
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeSynth(
    mut env: JNIEnv,
    _class: JClass,
    text: JString,
    lang: JString,
    voice_name: JString,
) -> jfloatArray {
    let input = match env.get_string(&text) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return std::ptr::null_mut(),
    };
    let lang = match env.get_string(&lang) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return std::ptr::null_mut(),
    };
    let voice_name = match env.get_string(&voice_name) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return std::ptr::null_mut(),
    };
    let started = Instant::now();
    let Some((runtime, tts, _default_voice)) = engine_handles() else {
        return std::ptr::null_mut();
    };
    let language = match NarrationLang::parse(&lang) {
        Ok(value) => value,
        Err(error) => {
            log::error!("synthesis rejected: {error}");
            return std::ptr::null_mut();
        }
    };

    let result = if language.is_english() {
        runtime.block_on(tts.synth(input.as_str(), Voice::new(voice_name)))
    } else {
        match phonemize(&lang, &input) {
            Ok(ipa) => {
                log::info!("phonemized: lang={lang} ipa_chars={}", ipa.chars().count());
                runtime.block_on(tts.synth_phonemes(ipa, Voice::new(voice_name)))
            }
            Err(error) => {
                log::error!("phonemisation failed: lang={lang} error={error}");
                return std::ptr::null_mut();
            }
        }
    };

    match result {
        Ok((samples, took)) => {
            log::info!(
                "synthesis: lang={} generationMs={} wallMs={} samples={} audioMs={}",
                lang,
                took.as_millis(),
                started.elapsed().as_millis(),
                samples.len(),
                if samples.is_empty() { 0 } else { samples.len() * 1000 / SAMPLE_RATE }
            );
            match env.new_float_array(samples.len() as i32) {
                Ok(array) => {
                    if env.set_float_array_region(&array, 0, &samples).is_err() {
                        return std::ptr::null_mut();
                    }
                    array.into_raw()
                }
                Err(_) => std::ptr::null_mut(),
            }
        }
        Err(error) => {
            log::error!("synthesis failed: lang={lang} error={error}");
            std::ptr::null_mut()
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeStreamStart(
    mut env: JNIEnv,
    _class: JClass,
    text: JString,
    lang: JString,
    voice_name: JString,
) -> jstring {
    let input = match env.get_string(&text) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return to_jstring(&mut env, "text unavailable"),
    };
    let lang = match env.get_string(&lang) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return to_jstring(&mut env, "language unavailable"),
    };
    let voice_name = match env.get_string(&voice_name) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => return to_jstring(&mut env, "voice unavailable"),
    };
    let language = match NarrationLang::parse(&lang) {
        Ok(value) => value,
        Err(error) => return to_jstring(&mut env, &error),
    };
    if !language.is_english() {
        // French and Spanish are prephonemized in nativeSynth; the Java layer
        // deliberately falls back to monolithic synthesis for those locales.
        return to_jstring(&mut env, "prephonemized stream not available");
    }
    let Some((runtime, tts, _default_voice)) = engine_handles() else {
        return to_jstring(&mut env, "engine not initialized");
    };
    let result = runtime.block_on(async {
        let (mut sink, stream) = tts.stream::<String, _>(Voice::new(voice_name));
        sink.synth(input).await?;
        Ok::<_, kokoro_en::KokoroError>((sink, stream))
    });
    match result {
        Ok((sink, stream)) => {
            let mut slot = stream_slot().lock().unwrap();
            *slot = Some(StreamSession {
                sink: Some(sink),
                stream,
            });
            std::ptr::null_mut()
        }
        Err(error) => {
            log::error!("stream start failed: {error}");
            to_jstring(&mut env, &format!("stream start failed: {error}"))
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeStreamPush(
    mut env: JNIEnv,
    _class: JClass,
    text: JString,
) {
    let input = match env.get_string(&text) {
        Ok(value) => value.to_string_lossy().to_string(),
        Err(_) => {
            log::error!("stream push: text unavailable");
            return;
        }
    };
    let Some((runtime, _tts, _voice)) = engine_handles() else {
        return;
    };
    let mut slot = stream_slot().lock().unwrap();
    let Some(session) = slot.as_mut() else {
        log::error!("stream push: no active stream");
        return;
    };
    let Some(sink) = session.sink.as_mut() else {
        log::error!("stream push: input already closed");
        return;
    };
    if let Err(error) = runtime.block_on(sink.synth(input)) {
        log::error!("stream push failed: {error}");
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeStreamFinish(
    _env: JNIEnv,
    _class: JClass,
) {
    let mut slot = stream_slot().lock().unwrap();
    if let Some(session) = slot.as_mut() {
        session.sink.take();
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeStreamNext(
    env: JNIEnv,
    _class: JClass,
) -> jfloatArray {
    let Some((runtime, _tts, _voice)) = engine_handles() else {
        return std::ptr::null_mut();
    };
    let next = {
        let mut slot = stream_slot().lock().unwrap();
        let Some(session) = slot.as_mut() else {
            return std::ptr::null_mut();
        };
        runtime.block_on(session.stream.next())
    };
    match next {
        Some((samples, _took)) => {
            match env.new_float_array(samples.len() as i32) {
                Ok(array) => {
                    if env.set_float_array_region(&array, 0, &samples).is_err() {
                        return std::ptr::null_mut();
                    }
                    array.into_raw()
                }
                Err(_) => std::ptr::null_mut(),
            }
        }
        None => {
            std::ptr::null_mut()
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeStreamClear(
    _env: JNIEnv,
    _class: JClass,
) {
    let mut slot = stream_slot().lock().unwrap();
    if slot.is_some() {
        *slot = None;
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_sami_1gor_daymark_tts_KokoroLocalTtsEngine_nativeRelease(
    _env: JNIEnv,
    _class: JClass,
) {
    *stream_slot().lock().unwrap() = None;
    let mut slot = engine_slot().lock().unwrap();
    *slot = None;
}

#[cfg(test)]
mod tests {
    use super::SAMPLE_RATE;
    use std::path::Path;

    /// Regression: English OOV text must be phonemised by the bundled
    /// espeak-ng using the committed data, never degraded to Misaki-only.
    #[test]
    fn english_oov_uses_bundled_espeak_data() {
        let assets = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../artifacts/weather-app/android/daymark-voice/src/main/assets");
        assert!(
            assets.join("espeak-ng-data").is_dir(),
            "packaged espeak-ng-data missing at {}",
            assets.display()
        );
        std::env::set_var("PIPER_ESPEAKNG_DATA_DIRECTORY", &assets);
        std::env::set_var("KOKORO_G2P_REQUIRE_ESPEAK", "1");
        std::env::set_var("KOKORO_G2P_LANG", "b");
        std::env::set_var("KOKORO_ESPEAK_NG", "0");
        std::env::set_var("KOKORO_G2P_SEGMENT_ESPEAK", "0");

        let ipa = kokoro_en::g2p("eBook", false).expect("English OOV G2P");
        assert!(!ipa.contains('❓'), "degraded Misaki-only output: {ipa}");
        assert!(ipa.contains('ʊ'), "espeak-ng OOV phones missing: {ipa}");
    }

    /// Host-only runtime evidence for French/Spanish narration.
    ///
    /// This is the production pipeline without the JNI/Android layer: the
    /// same piper-plus-g2p phonemiser, then Kokoro's prephonemised synthesis
    /// with the packaged ff_siwis/em_alex voice packs.
    ///
    /// Run explicitly:
    ///   DAYMARK_KOKORO_MODEL=.../model_quantized.onnx \
    ///   DAYMARK_KOKORO_VOICES=.../voices \
    ///   DAYMARK_EVIDENCE_DIR=... \
    ///   cargo test --release -- --ignored --nocapture multilingual_synthesis_is_audible
    #[test]
    #[ignore = "host evidence: requires the downloaded Kokoro model and voice packs"]
    fn multilingual_synthesis_is_audible() {
        use kokoro_en::{KokoroTts, Voice};
        use std::path::PathBuf;

        let model = std::env::var("DAYMARK_KOKORO_MODEL")
            .expect("DAYMARK_KOKORO_MODEL must point at model_quantized.onnx");
        let voices = std::env::var("DAYMARK_KOKORO_VOICES")
            .expect("DAYMARK_KOKORO_VOICES must point at the directory containing the .bin voices");
        let evidence_dir = std::env::var("DAYMARK_EVIDENCE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                Path::new(env!("CARGO_MANIFEST_DIR")).join("target/evidence")
            });
        std::fs::create_dir_all(&evidence_dir).expect("create evidence dir");

        // Quantized models cannot use the macOS CoreML provider; force CPU so
        // the host result reflects the Android execution provider.
        std::env::set_var("KOKORO_ORT_PROVIDER", "cpu");

        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .expect("tokio runtime");
        let tts = runtime
            .block_on(KokoroTts::new(&model, &voices))
            .expect("load Kokoro model and voice packs");

        let cases = [
            (
                "fr-FR",
                "ff_siwis",
                "Il fait douze degrés à Paris, le ciel est dégagé et le vent souffle doucement cet après-midi.",
            ),
            (
                "es-ES",
                "em_alex",
                "Hace doce grados en Madrid, el cielo está despejado y el viento sopla suave por la tarde.",
            ),
        ];

        for (lang, voice, text) in cases {
            let ipa = crate::piper_g2p::phonemize(lang, text).expect("multilingual G2P");
            assert!(
                ipa.chars().count() > 10,
                "{lang}: unexpectedly short IPA {ipa:?}"
            );
            let (samples, _took) = runtime
                .block_on(tts.synth_phonemes(&ipa, Voice::new(voice)))
                .unwrap_or_else(|error| panic!("{lang}: Kokoro synthesis failed: {error}"));

            // 0.5 s is a deliberately loose floor: the sentences above are
            // several seconds at 24 kHz, so a truncated/empty engine fails.
            assert!(
                samples.len() >= SAMPLE_RATE / 2,
                "{lang}: only {} samples",
                samples.len()
            );
            let mut sum_squares = 0.0f64;
            let mut peak = 0.0f32;
            for sample in &samples {
                assert!(sample.is_finite(), "{lang}: non-finite sample");
                let value = *sample as f64;
                sum_squares += value * value;
                peak = peak.max(sample.abs());
            }
            let rms = (sum_squares / samples.len() as f64).sqrt();
            assert!(rms > 0.005, "{lang}: output is effectively silent (rms={rms})");
            assert!(peak > 0.01, "{lang}: output has no signal (peak={peak})");

            let duration_ms = samples.len() * 1000 / SAMPLE_RATE;
            let wav = evidence_dir.join(format!("kokoro-{voice}.wav"));
            write_pcm16_wav(&wav, &samples).expect("write evidence WAV");
            let wav_bytes = std::fs::read(&wav).expect("read evidence WAV");
            println!(
                "EVIDENCE {{\"lang\":\"{lang}\",\"engine\":\"kokoro\",\"voice\":\"{voice}\",\"ipa_chars\":{},\"samples\":{},\"duration_ms\":{},\"rms\":{:.6},\"peak\":{:.6},\"wav\":\"{}\",\"wav_bytes\":{},\"fnv1a64\":\"{:016x}\"}}",
                ipa.chars().count(),
                samples.len(),
                duration_ms,
                rms,
                peak,
                wav.display(),
                wav_bytes.len(),
                fnv1a64(&wav_bytes),
            );
        }
    }

    fn fnv1a64(bytes: &[u8]) -> u64 {
        let mut hash = 0xcbf29ce484222325u64;
        for byte in bytes {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash
    }

    fn write_pcm16_wav(path: &Path, samples: &[f32]) -> std::io::Result<()> {
        let data_bytes = (samples.len() * 2) as u32;
        let mut out = Vec::with_capacity(44 + data_bytes as usize);
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes()); // PCM
        out.extend_from_slice(&1u16.to_le_bytes()); // mono
        out.extend_from_slice(&(SAMPLE_RATE as u32).to_le_bytes());
        out.extend_from_slice(&(SAMPLE_RATE as u32 * 2).to_le_bytes());
        out.extend_from_slice(&2u16.to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data_bytes.to_le_bytes());
        for sample in samples {
            let value = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
            out.extend_from_slice(&value.to_le_bytes());
        }
        std::fs::write(path, out)
    }
}
