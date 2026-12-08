# Kokoro local TTS (shared production source)

This directory started as the local Kokoro proof of concept and now contains
the **shared production Rust/JNI source and the fetch/build scripts** for
[pguso/kokoro](https://github.com/pguso/kokoro). The production consumer is the
Capacitor plugin module:

```
artifacts/weather-app/android/daymark-voice/
```

Production facts:

- model: `model_quantized.onnx` (SHA-256 verified by the fetch script)
- voice: `bm_fable` (SHA-256 verified by the fetch script)
- G2P: loqui-g2p 0.4.0 (MIT) — misaki-compatible lexicons plus an embedded neural OOV model, compiled into the JNI library (`android/kokoro-poc/patches/kokoro-loqui-g2p.patch`). No eSpeak source, crate, symbol or data in `libkokoro_jni.so`; the separate sherpa ASR JNI is disclosed below.
- the scripts populate **both** the production plugin module and the retained
  TWA rollback project, and fail clearly if the `daymark-voice` module is
  missing

The legacy `KokoroTtsTestActivity` (TWA rollback project only, at
`android/app/`) remains as a diagnostic/historical test screen. It is **not**
the production launch path; the production app is the Capacitor shell. Its
frozen engine copy must not be edited (see `android/README.md`).

Diagnostic launch (legacy TWA rollback project only):

```bash
adb shell am start -n io.github.sami_gor.daymark/.KokoroTtsTestActivity
adb logcat -s DaymarkKokoroTts
```

## Pinned versions

| Component | Version |
|---|---|
| pguso/kokoro (`kokoro-en`) | commit `b42bd5cf915163607cb51984cabf273dcf09755e`, crate 0.1.5 (Rust edition 2024) |
| `ort` crate | 2.0.0-rc.13 (resolved from the crate's `2.0.0-rc.11` caret) |
| ONNX Runtime | 1.28.0 for `aarch64-linux-android`, statically linked by `ort-sys` |
| Rust | 1.98.1 (`aarch64-linux-android` target) |
| Android NDK | 29.0.14206865 (clang `aarch64-linux-android26`) |
| loqui-g2p | 0.4.0, MIT code + Apache-2.0 embedded misaki lexicons and G2P weights (see `THIRD-PARTY-NOTICES.md`) |
| English G2P data | embedded in `libkokoro_jni.so`; no asset tree and no eSpeak data |
| Model | `onnx/model_quantized.onnx`, sha256 `fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478` (92,361,116 B) |
| Voice | `bm_fable.bin`, sha256 `f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1` (522,240 B) |

British male voices available in the official collection (all 522,240 B):
`bm_daniel`, `bm_fable`, `bm_george`, `bm_lewis`. **bm_fable** is the selected
narration voice; `bm_george` was the initial pick and is no longer bundled.

## Build

```bash
# 1. assets (build-time download only; the app never downloads the model or voice)
android/kokoro-poc/scripts/fetch-kokoro-assets.sh

# 2. native library (clones the pinned crate into .build/, cross-compiles with the NDK)
# Adjust this machine-specific NDK location if your Android NDK is installed elsewhere.
ANDROID_NDK_HOME=$HOME/.bubblewrap/android_sdk/ndk/29.0.14206865 \
  android/kokoro-poc/scripts/build-kokoro-android.sh

# 3. Production Capacitor Android app (the root android/ directory is TWA rollback only)
cd artifacts/weather-app/android
./gradlew :app:assembleDebug
# For a signed production bundle, use :app:bundleRelease with the release keystore config.
```

`android/kokoro-poc/.build/`, `android/kokoro-poc/rust/.build/`, `android/.cargo/`, the fetched assets and the
generated `jniLibs/` are gitignored; the scripts reproduce them.

The scripts populate two shells: the original TWA test app (`android/app`) and
the production Capacitor plugin module
(`artifacts/weather-app/android/daymark-voice`), which packages the same
`libkokoro_jni.so`, model and `bm_fable` voice for the DaymarkVoice plugin.
For Google Play releases, build from `artifacts/weather-app/android/`; the
repo-root `android/` project is historical rollback material, not the current
production app.

## G2P path (loqui-g2p, GPL-free)

English uses **loqui-g2p 0.4.0** (MIT), a Rust reimplementation of misaki's
English pipeline: spaCy-compatible tokenisation, Penn Treebank tagging, the
misaki gold/silver lexicons, heteronyms, stress, morphology, and number,
currency and year reading. Where upstream misaki calls eSpeak NG (GPL-3.0) for
unknown words, loqui-g2p uses a small embedded character-level BART model
trained on the same lexicons. The output is in Kokoro's misaki phoneme
alphabet, so it feeds the tokenizer directly.

The build applies two patches to the pinned pguso/kokoro checkout:

```text
scripts/kokoro-synth-phonemes.patch       prephonemized synthesis entry point
patches/kokoro-loqui-g2p.patch            English G2P -> loqui-g2p; removes the
                                          eSpeak/misaki/cmudict build inputs
```

`build-kokoro-android.sh` then deletes `src/g2p/`, `src/transcription/`
(including `en_ipa.c`, a copy of eSpeak NG's translation engine) and `build.rs`
so no GPL phonemization source can be compiled. A source guard fails the build
if any eSpeak crate/API reference survives, and post-build guards fail if
`libkokoro_jni.so` contains an eSpeak symbol or string.

`bm_fable` is British English, so `nativeInit` sets `KOKORO_G2P_LANG=b`;
loqui-g2p then uses its British lexicons and OOV model. `nativeInit` probes
both ordinary prose and an OOV name (`Zorbulate`) before reporting `READY`;
malformed embedded data fails initialization instead of letter-spelling
narration or silently degrading to Misaki-only output.

The lexicons, tagger and neural weights are compiled into
`libkokoro_jni.so` from the crate (about 20 MB uncompressed). There is no
`espeak-ng-data` asset tree, no runtime copy step, and no external data file to
download on device. `KokoroLocalTtsEngine` only materialises the Kokoro model
and voice packs.

Licensing: loqui-g2p is MIT; its embedded misaki 0.9.4 lexicons and English G2P
logic are Apache-2.0, its spaCy tokenizer rules are MIT, and its tagger weights
are original. No GPL code or data is linked in `libkokoro_jni.so`. Full attribution and licence
texts are in `THIRD-PARTY-NOTICES.md`; the previous
`licenses/GPL-3.0.txt` file was removed with the Kokoro eSpeak dependency. The separate sherpa ASR JNI statically links eSpeak NG (GPL-3.0-or-later), and its GPL-3.0 text is packaged at `assets/licenses/GPL-3.0.txt`.

## JNI / FFI architecture

```
DaymarkVoicePlugin (production, Capacitor) / KokoroTtsTestActivity (legacy)
  -> KokoroLocalTtsEngine  (implements LocalTtsEngine: initialize/speak/stop/isSpeaking/shutdown)
       -> System.loadLibrary("kokoro_jni")
       -> nativeInit(modelPath, voicePath, "bm_fable") -> error string | null
       -> nativeSynth(text) -> float[24000 Hz mono PCM]  (fallback path)
       -> nativeStreamStart(text) -> error string | null  (sentence streaming)
       -> nativeStreamPush(text)  (additional TTS segments, same stream)
       -> nativeStreamFinish()    (closes segment input)
       -> nativeStreamNext() -> next sentence float[] | null when finished
       -> nativeStreamClear()
       -> nativeRelease()
            Rust cdylib (android/kokoro-poc/rust, jni + tokio)
              -> pguso/kokoro KokoroTts::new / synth
              -> ONNX Runtime (static)
       -> AudioTrack (PCM16, 24 kHz, mono)
```

On first initialization the model and voice are copied from APK assets into
`filesDir/kokoro/` (Kokoro loads from files); later launches skip the copy.

## Emulator results (Android 16 / API 36, Pixel 7 AVD, arm64-v8a)

*Emulator-only numbers; they are not a substitute for real-device testing.*

| Measurement | Value |
|---|---|
| Initialization | **READY**, 3874 ms model load (+2087 ms first-run asset copy) |
| First synthesis | generation 3466 ms, 102,600 samples, 4,275 ms audio, first buffer 5,271 ms after tap |
| Second synthesis | audio 4,275 ms, first buffer 4,758 ms after tap |
| Stop during playback | state `STOPPED`, playback finished `stopped=true` |
| Offline (airplane mode, force-stop, relaunch) | READY + synthesis succeeded, 4,386 ms first buffer |
| Memory before init | heapUsedKb 2,988 / PSS 37,711 kB |
| Memory after init | heapUsedKb 4,036 / PSS 218,417 kB |
| Memory during synthesis | heapUsedKb ~3,000–4,300 / PSS ~455–559 MB (see streaming pass below) |
| Memory after playback | heapUsedKb ~3,100–4,400 / PSS ~456–559 MB |

The activity never crashed; the AudioTrack playback path completed. Emulator
logs do not evaluate subjective sound quality. A later physical-device pass is
recorded in `docs/release/android-production-readiness.md` §18: playback was
audible and intelligible, but a formal voice-quality evaluation was not part of
that brief pass.

## Streaming performance pass

Synthesis now streams sentence-by-sentence through `KokoroTts::stream()` and
each chunk is written to a single AudioTrack as it arrives; `nativeSynth`
remains as a fallback when streaming cannot start. The release profile adds
`panic = "abort"` and `codegen-units = 1` on top of the existing `lto`/`strip`.

*Emulator-only numbers (API 36 arm64, warm engine); they are not device
performance. The latency/PSS table was measured with `bm_george`; the bundled
voice was later switched to `bm_fable` (same 522,240 B, no architecture
change).*

| Measurement | Monolithic (before) | Streaming (after) |
|---|---|---|
| First audio after tap | 3,377–4,839 ms | 1,524–1,728 ms release; 1,364–1,534 ms debug |
| Steady-state PSS | ~559 MB | ~502 MB debug; ~474 MB release |
| `libkokoro_jni.so` | 61,188,576 B | 60,881,072 B |
| Release APK | 164,402,301 B | 164,094,790 B |
| Release AAB | 84,137,751 B | 84,013,485 B |

Memory growth is an ONNX Runtime arena warm-up: +265 MB on the first
synthesis, +77 MB on the second, then flat (±0.1 MB) across later runs; there
is no per-synthesis leak. Session and voice are reused for every synthesis.

Sentence-level streaming adds a short pause per sentence (total audio for the
two-sentence test text grew 4,275 ms to 5,250 ms). Chunk 2 is generated while
chunk 1 plays, but with a very short first sentence ("Good morning.") a
~0.9–1.2 s inter-sentence pause remains audible. Sentence merging is future
work, not part of this pass.

## Sizes

The native-library sizes are measured from the V2.5 loqui-g2p build
(2026-12-01, NDK 29, Rust 1.98.1). APK/AAB rows are historical measurements
and were not rebuilt in this pass.

| Artifact | Size |
|---|---|
| Model | 92,361,116 B |
| Voice | 522,240 B |
| `libkokoro_jni.so` (Rust + static ONNX Runtime + loqui-g2p data) | 67,288,472 B |
| `libc++_shared.so` (NDK C++ runtime, required by the static ONNX Runtime) | 9,290,184 B |
| Native libraries total | 76,578,656 B |
| English G2P data | embedded in `libkokoro_jni.so`; no asset tree |
| Previous espeak-enabled native libraries total | 99,379,672 B |
| Change | **-22,801,016 B (~-21.7 MiB)** |
| Debug APK (historically pre-espeak) | 168,119,774 B |
| Release APK (historically pre-espeak) | 164,094,790 B |
| Release AAB (historically pre-espeak) | 84,013,485 B |
| Daymark baseline AAB (main, TWA only) | 1,180,563 B |

## Licensing matrix

| Component | License | Redistributed | Notes |
|---|---|---|---|
| pguso/kokoro (`kokoro-en` 0.1.5) | Apache-2.0 | Yes (compiled) | Attribution required |
| Kokoro model weights (`model_quantized.onnx`) | Apache-2.0 | Yes (asset) | hexgrad/onnx-community release; verify upstream card |
| `bm_fable.bin` voice | Apache-2.0 (per model repo) | Yes (asset) | Per-voice training-data provenance is not documented upstream — review |
| ONNX Runtime 1.28.0 (static) | MIT | Yes (linked) | Downloaded by `ort-sys` at build time |
| `ort` / `ort-sys` | MIT OR Apache-2.0 | Yes (compiled) | |
| tokio, log, android_logger, jni, bincode, fancy-regex, regex, futures, pin-project, ndarray, serde, serde_json, unicode-normalization, libm, thiserror | MIT / Apache-2.0 | Yes (compiled) | Permissive |
| loqui-g2p 0.4.0 | MIT (code); embedded misaki lexicons/weights Apache-2.0; spaCy tokenizer rules MIT | Yes (compiled) | English G2P; embedded data, no eSpeak source/crate/data |
| ~~espeak-ng 1.52.0.1 / espeak-rs-sys 0.1.9~~ | ~~GPL-3.0-or-later~~ | **Removed** | Replaced by loqui-g2p in the Kokoro JNI; the old root GPL text was removed. The separate sherpa ASR JNI statically links eSpeak NG (GPL-3.0-or-later). |

No GPL component is linked or packaged in the Kokoro JNI. The separate sherpa ASR JNI statically links eSpeak NG (GPL-3.0-or-later); the packaged notice discloses it and includes `GPL-3.0.txt`. The remaining open question is the
per-voice training-data provenance of `bm_fable`, which upstream does not
document.

## Comparison with the Sherpa POC (`poc/local-tts` — a local, unpublished branch; the figures below come from local notes and are not reproducible from a fresh clone)

| | Sherpa POC | Kokoro POC |
|---|---|---|
| Voice | Piper `en_GB-northern_english_male-medium` | Kokoro `bm_fable` |
| Runtime | sherpa-onnx (Apache-2.0) | pguso/kokoro (Apache-2.0) + ONNX Runtime (MIT) |
| G2P | Piper/espeak-ng data | loqui-g2p (MIT) misaki lexicons + embedded neural OOV |
| Initialization on this emulator | **Aborted** (`FORTIFY: pthread_mutex_lock called on a destroyed mutex`) on API 35 and 36, both AAR variants | **READY**, repeats cleanly |
| AAB increase | ~+101 MB (static-link build) | ~+79.1 MB |
| Licensing concerns | GPL-3.0 `espeak-ng-data`, CC-BY-SA voice dataset | No GPL in the Kokoro path: loqui-g2p (MIT/Apache-2.0) replaced eSpeak; the separate sherpa ASR JNI has eSpeak NG (GPL-3.0-or-later); per-voice provenance undocumented |
| Model quality expectation | Piper medium, robust G2P for OOV words | Kokoro-82M int8; natural prosody; embedded neural OOV covers unusual words |

## Limitations

- Measurements are emulator-only; latency on real phones is expected to be
  substantially lower.
- PSS warms up over the first two syntheses (ONNX Runtime arena growth) and
  then plateaus; see the streaming pass section.
- English OOV pronunciation now uses loqui-g2p's embedded neural model
  (trained on the misaki lexicons), but the on-device voice-quality review is
  still pending (no device was available in this remediation pass). The
  host-side G2P tests cover common words, OOV names and the Kokoro vocabulary;
  they do not substitute for listening. Numerical edge cases such as bare
  four-digit years inherit loqui-g2p's number reader and should be checked on
  device before shipping a surface that speaks them.
- A formal subjective voice-quality evaluation was not performed. The later
  brief physical-device pass noted audible, intelligible playback (§18 of
  `docs/release/android-production-readiness.md`), but did not constitute a
  structured quality assessment.