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
- G2P: Misaki + bundled in-process espeak-ng OOV fallback (compiled English data packaged)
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
| ONNX Runtime | 1.28.2 for `aarch64-linux-android`, statically linked by `ort-sys` |
| Rust | 1.98.1 (`aarch64-linux-android` target) |
| Android NDK | 29.0.14206865 (clang `aarch64-linux-android26`) |
| espeak-ng (via espeak-rs-sys 0.1.9 Daymark fork) | 1.52.0.1, GPL-3.0-or-later |
| espeak-ng English data | 6 files, 828 KiB, SHA-256 pinned in `EspeakDataAssets.java` and `SHA256SUMS` |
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

`android/kokoro-poc/.build/`, `android/.cargo/`, the fetched assets and the
generated `jniLibs/` are gitignored; the scripts reproduce them.

The scripts populate two shells: the original TWA test app (`android/app`) and
the production Capacitor plugin module
(`artifacts/weather-app/android/daymark-voice`), which packages the same
`libkokoro_jni.so`, model and `bm_fable` voice for the DaymarkVoice plugin.
For Google Play releases, build from `artifacts/weather-app/android/`; the
repo-root `android/` project is historical rollback material, not the current
production app.

## G2P path (Misaki + bundled espeak-ng OOV)

English uses `kokoro-en` with its `g2p-espeak` feature: Misaki POS/lexicon
G2P, with the bundled in-process `espeak-rs`/`espeak-ng` fallback for words
Misaki does not know (names, abbreviations, arbitrary spellings). `bm_fable`
is British English, so the engine sets `KOKORO_G2P_LANG=b`; the packaged
espeak-ng data supplies the matching `en`/`en-gb` voice.

The APK contains no `espeak-ng` executable. `KOKORO_ESPEAK_NG=0` and
`KOKORO_G2P_SEGMENT_ESPEAK=0` keep the CLI/subprocess paths disabled, and
`KOKORO_G2P_REQUIRE_ESPEAK=1` makes `kokoro-en` fail rather than silently
degrade to Misaki-only. `nativeInit` additionally phonemises a probe word
through `espeak-rs` before reporting `READY`; missing or corrupt data fails
initialization instead of letter-spelling English narration.

Compiled data is committed under
`artifacts/weather-app/android/daymark-voice/src/main/assets/espeak-ng-data/`
and copied to `filesDir/espeak-ng-data` by `KokoroLocalTtsEngine` with
per-file size and SHA-256 pins. The committed subset is 828 KiB: `phondata`,
`phonindex`, `phontab`, `intonations`, `en_dict`, and `lang/gmw/en`.

espeak-rs-sys 0.1.9 cannot cross-compile to Android as published: bindgen
lacks the NDK sysroot, CMake is not given the NDK toolchain/ABI, and macOS
framework flags are emitted for the Android target. The source fork under
`rust/vendor/espeak-rs-sys` carries the fix; the patch is
`patches/espeak-rs-sys-0.1.9-android.patch` (SHA-256
`3333687cf2f23c6be70c3c2d8d283033ee8dca383b82f103c6f4936bc1f38f75`).

Licensing: espeak-ng and its data are GPL-3.0-or-later and are now
redistributed in the Android app; the full text is in `licenses/GPL-3.0.txt`
and `rust/vendor/espeak-rs-sys/COPYING.GPL-3.0.txt`. The MIT wrapper retains
its upstream license.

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

The native-library and espeak data sizes are measured from the espeak-enabled
build. APK/AAB rows are pre-espeak historical measurements and were not
rebuilt in this pass.

| Artifact | Size |
|---|---|
| Model | 92,361,116 B |
| Voice | 522,240 B |
| `libkokoro_jni.so` (Rust + static ONNX Runtime + espeak-ng) | 90,089,488 B |
| `libc++_shared.so` (NDK runtime, required by espeak-ng) | 9,290,184 B |
| espeak-ng English data (`assets/espeak-ng-data`) | 828 KiB |
| Debug APK (pre-espeak) | 168,119,774 B |
| Release APK (pre-espeak) | 164,094,790 B |
| Release AAB (pre-espeak) | 84,013,485 B |
| Daymark baseline AAB (main, TWA only) | 1,180,563 B |
| AAB increase | **+82,832,922 B (~79.0 MiB)** |

## Licensing matrix

| Component | License | Redistributed | Notes |
|---|---|---|---|
| pguso/kokoro (`kokoro-en` 0.1.5) | Apache-2.0 | Yes (compiled) | Attribution required |
| Kokoro model weights (`model_quantized.onnx`) | Apache-2.0 | Yes (asset) | hexgrad/onnx-community release; verify upstream card |
| `bm_fable.bin` voice | Apache-2.0 (per model repo) | Yes (asset) | Per-voice training-data provenance is not documented upstream — review |
| ONNX Runtime 1.28.2 (static) | MIT | Yes (linked) | Downloaded by `ort-sys` at build time |
| `ort` / `ort-sys` | MIT OR Apache-2.0 | Yes (compiled) | |
| tokio, log, android_logger, jni, bincode, fancy-regex, regex, futures, pin-project, ndarray, num2words, unicode-segmentation | MIT / Apache-2.0 | Yes (compiled) | Permissive |
| misaki-rs 0.3.0 | MIT | Yes (compiled) | Lexicons/tagger embedded; espeak feature enabled |
| cmudict-fast 0.8.0 | MIT/Apache-2.0 | Yes (compiled) | CMUdict-derived data |
| waken_snowball 0.1.0 | BSD-3-Clause | Yes (compiled) | |
| `language-tokenizer` 0.1.0 | WTFPL-2.0 (`license-file`, no SPDX field) | Yes (compiled) | Permissive; cleared |
| espeak-ng 1.52.0.1 (via espeak-rs-sys 0.1.9 fork) | GPL-3.0-or-later | **Yes** | English OOV fallback; source + compiled data redistributed |

`language-tokenizer` 0.1.0 ships `LICENSE.md` (WTFPL-2.0) and is permissive;
the remaining open question is the per-voice training-data provenance of
`bm_fable`, which upstream does not document.

## Comparison with the Sherpa POC (`poc/local-tts` — a local, unpublished branch; the figures below come from local notes and are not reproducible from a fresh clone)

| | Sherpa POC | Kokoro POC |
|---|---|---|
| Voice | Piper `en_GB-northern_english_male-medium` | Kokoro `bm_fable` |
| Runtime | sherpa-onnx (Apache-2.0) | pguso/kokoro (Apache-2.0) + ONNX Runtime (MIT) |
| G2P | Piper/espeak-ng data | Misaki + embedded GB lexicons + bundled espeak-ng OOV |
| Initialization on this emulator | **Aborted** (`FORTIFY: pthread_mutex_lock called on a destroyed mutex`) on API 35 and 36, both AAR variants | **READY**, repeats cleanly |
| AAB increase | ~+101 MB (static-link build) | ~+79.1 MB |
| Licensing concerns | GPL-3.0 `espeak-ng-data`, CC-BY-SA voice dataset | GPL-3.0 espeak-ng source/data (now bundled); `language-tokenizer` WTFPL-2.0 (cleared); per-voice provenance undocumented |
| Model quality expectation | Piper medium, robust G2P for OOV words | Kokoro-82M int8; natural prosody; bundled espeak-ng covers unusual words |

## Limitations

- Measurements are emulator-only; latency on real phones is expected to be
  substantially lower.
- PSS warms up over the first two syntheses (ONNX Runtime arena growth) and
  then plateaus; see the streaming pass section.
- English OOV pronunciation now uses the bundled espeak-ng, but the
  on-device voice-quality review is still pending (no device was available in
  this remediation pass).
- A formal subjective voice-quality evaluation was not performed. The later
  brief physical-device pass noted audible, intelligible playback (§18 of
  `docs/release/android-production-readiness.md`), but did not constitute a
  structured quality assessment.