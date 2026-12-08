# Third-party notices

Daymark is MIT-licensed (see [LICENSE](LICENSE)). It redistributes the
third-party components listed below, each under its own licence. None of them
is relicensed by the MIT licence.

The table records what is redistributed in which build. The "V2" column is the
Android release line that ships as 2.5.0. The **packaged** copy of this notice,
`artifacts/weather-app/android/app/src/main/assets/licenses/THIRD-PARTY-NOTICES.md`,
is authoritative for a shipped build: it carries the V2.5 rows in full
(including the `ff_siwis` French and `em_alex` Spanish Kokoro voices and their
SHA-256 values) and is the file verified inside the APK/AAB by
`artifacts/weather-app/android/scripts/verify-narration-package.mjs`. This
repository-level copy is the short version and may lag; do not use it to decide
what ships.

The two questions this file deliberately keeps apart: the narration voices are
**not** all redistributed in 2.5.0 — `fetch-kokoro-assets.sh` stages
`model_quantized.onnx` and `bm_fable.bin` by default, so the French and Spanish
`.bin` files are not packaged unless `KOKORO_VOICES` opts them in for the 2.5.1
work — while **presented** narration in 2.5.0 is English only, with French and
Spanish deferred to 2.5.1. `verify-narration-package.mjs` requires the model and
the English voice and treats `ff_siwis`/`em_alex` as optional-but-pinned, so a
package that carries them still cannot carry different bytes.

| Component | Version | Licence | Redistributed in | Notes |
|---|---|---|---|---|
| [Parakeet TDT 0.6B v3 (int8)](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) model weights | 0.6B v3, int8 | **CC BY 4.0** | V2 Android 2.5.0 | `encoder.int8.onnx`, `decoder.int8.onnx`, `joiner.int8.onnx`, `tokens.txt`. Fetched at build time by `android/kokoro-poc/scripts/fetch-parakeet-assets.sh` from the Daymark-controlled immutable release asset `https://github.com/Sami-Gor/daymark/releases/download/parakeet-tdt-0.6b-v3-int8-v1/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2` (verified immutable release asset; see [the model retrieval policy](docs/release/reproducible-build-guide.md#51-parakeet-model-retrieval-policy)), archive SHA-256 `5793d0fd397c5778d2cf2126994d58e9d56b1be7c04d13c7a15bb1b4eafb16bf`. The upstream release asset was replaced on 2026-11-07 with different bytes and is not used. **Int8 form:** the redistributed files are the pre-quantised int8 ONNX export published in the sherpa-onnx release, not a conversion performed by Daymark; Daymark redistributes them unmodified. Attribution and licence link below. |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) runtime (Android AAR) | 1.13.8 + Daymark patches 0001/0002 | **Apache-2.0** | V2 Android 2.5.0 | Locally rebuilt Daymark artifact tracked in this repository and verified at build time by `android/kokoro-poc/scripts/fetch-sherpa-onnx.sh`, SHA-256 `28afa7fa79dcbf585c2baad4301a67391cec0bc3e419bcd06eb19f736a6e9316`. **Built with `SHERPA_ONNX_ENABLE_TTS=OFF`** (ASR-only; no eSpeak NG, piper-phonemize or `OfflineTts` native entry points). It is not the upstream v1.13.8 release AAR: it applies the CVE-2026-108954 joiner-width validation (patch 0001) and the NeMo encoder-output validation (patch 0002) to the pinned upstream source. Contains the sherpa-onnx JNI libraries and, in turn, the ONNX Runtime libraries below. See `artifacts/weather-app/android/daymark-voice/SHERPA-ONNX-PROVENANCE.md`. |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) | not included (removed at build time) | — | **Not redistributed** | The sherpa-onnx AAR is built with `SHERPA_ONNX_ENABLE_TTS=OFF`, so the eSpeak NG fork is neither fetched nor linked and the `OfflineTts` native entry points are absent. Verified in the shipped `libsherpa-onnx-jni.so`: no eSpeak NG error strings, no `mbrola`, no `espeak-ng-data`, no `libespeak-ng.so` dependency. Kokoro narration uses loqui-g2p. See the packaged notice for the full statement. |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) (bundled in the sherpa-onnx AAR) | 1.28.2 | **MIT** | V2 Android 2.5.0 | `libonnxruntime.so`, arm64-v8a only, SHA-256 `33847ad43bffe204699fd4a27f7f3603452a8cdaf2f9a44983a0bc31ffcf2da1`. |
| [pguso/kokoro](https://github.com/pguso/kokoro) runtime | `kokoro-en` 0.1.5, commit `b42bd5cf915163607cb51984cabf273dcf09755e` | Apache-2.0 | v1.0.0 and V2 Android 2.5.0 | **Modified by Daymark.** Build patches: `scripts/kokoro-synth-phonemes.patch` and `patches/kokoro-loqui-g2p.patch` (SHA-256 `143b8d9613d882652cc4136c70a6dc62ce3d133945337eb2aebf756d85a6c5fc`), which replaces the English eSpeak/Misaki backend with loqui-g2p. `android/kokoro-poc/README.md` has the full build and licence matrix. |
| Kokoro model weights (`model_quantized.onnx`) | `kokoro-en` 0.1.5 | Apache-2.0 (upstream repository) | v1.0.0 and V2 Android 2.5.0 | SHA-256 `fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478`. |
| `bm_fable.bin` narration voice | — | Apache-2.0 (per the model repository) | v1.0.0 and V2 Android 2.5.0 | SHA-256 `f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1`. Per-voice training-data provenance is not documented upstream; unresolved, low risk. |
| [loqui-g2p](https://crates.io/crates/loqui-g2p) (English G2P) | 0.4.0 | **MIT** (code); embedded misaki lexicons and G2P weights **Apache-2.0**; spaCy tokenizer rules MIT | V2 Android builds (compiled into `libkokoro_jni.so`; release and debug POC) | GPL-free English G2P for Kokoro: a Rust reimplementation of misaki's English pipeline with an embedded character-level neural OOV model. It replaces the previous eSpeak NG/espeak-rs-sys path; **no eSpeak source, crate, symbol or data is linked or packaged in `libkokoro_jni.so`**; the separate sherpa-onnx JNI is disclosed in the packaged notice. Embedded data: `misaki-{us,gb}_{gold,silver}.json` (misaki 0.9.4, Apache-2.0), `g2p-en-{us,gb}.safetensors` (PeterReid/graphemes_to_phonemes, Apache-2.0), `spacy-en-tokenizer.json` (spaCy 3.8.16, MIT) and `tagger-en.bin` (original to loqui). Full attribution and MIT text are in the packaged notice at `artifacts/weather-app/android/app/src/main/assets/licenses/THIRD-PARTY-NOTICES.md`. |
| [Rust](https://www.rust-lang.org/) standard library and crates (`tokio`, `jni`, `log`, `android_logger`, `bincode`, `fancy-regex`, `regex`, `futures`, `pin-project`, `ndarray`, `serde`, `serde_json`, `unicode-normalization`, `libm`, `thiserror`, `loqui-g2p`) | see `android/kokoro-poc/README.md` and `Cargo.lock` | MIT / Apache-2.0 | v1.0.0 and V2 2.5.0 | Compiled into the Kokoro native library. No GPL crate is linked. |
| [Fraunces](https://github.com/undercasetype/Fraunces), [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans), [DM Mono](https://github.com/googlefonts/dm-mono) | — | SIL Open Font License 1.1 | v1.0.0 and V2 2.5.0 | Self-hosted; licence files in `artifacts/weather-app/src/fonts/LICENSE.md`. |
| [GeoNames](https://www.geonames.org/) locality dataset | — | **CC BY 4.0** | v1.0.0 and V2 2.5.0 | `localities-v1.json`, shipped as a static asset and looked up on the device. Attribution is shown in the app's privacy pages. |
| [Open-Meteo](https://open-meteo.com/) weather, air-quality and geocoding APIs | — | CC BY 4.0 | not redistributed; queried at runtime | Attribution requested in the app. |
| [Capacitor](https://capacitorjs.com/) core, CLI and Android | 8.5.1 / 8.1.1 | MIT | v1.0.0 and V2 2.5.0 | |
| AndroidX and Google libraries | see `artifacts/weather-app/android/variables.gradle` | Apache-2.0 | v1.0.0 and V2 2.5.0 | |

## Attribution required by CC BY 4.0

The Parakeet model weights are redistributed under CC BY 4.0, which requires
attribution and a licence link; an indication of changes is also required if
the redistributed weights are modified.

> **Parakeet TDT 0.6B v3** — model weights by NVIDIA Corporation, licensed under
> the [Creative Commons Attribution 4.0 International Licence](https://creativecommons.org/licenses/by/4.0/).
> Source: <https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3>.
> **Form:** the redistributed files are the pre-quantised int8 ONNX export
> published by the sherpa-onnx project; Daymark does not modify the weights.
> Used in Daymark for on-device speech-to-text through
> [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0).

The GeoNames locality dataset is redistributed under CC BY 4.0 and is
attributed in the app's privacy pages.

## Verifying the redistributed files

The build-time fetch scripts pin and verify every downloaded artefact:

| Artefact | SHA-256 |
|---|---|
| `sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2` | `5793d0fd397c5778d2cf2126994d58e9d56b1be7c04d13c7a15bb1b4eafb16bf` |
| `encoder.int8.onnx` | `acfc2b4456377e15d04f0243af540b7fe7c992f8d898d751cf134c3a55fd2247` |
| `decoder.int8.onnx` | `179e50c43d1a9de79c8a24149a2f9bac6eb5981823f2a2ed88d655b24248db4e` |
| `joiner.int8.onnx` | `3164c13fc2821009440d20fcb5fdc78bff28b4db2f8d0f0b329101719c0948b3` |
| `tokens.txt` | `d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d` |
| `sherpa-onnx-1.13.8-daymark-cve-2026-108954.aar` | `28afa7fa79dcbf585c2baad4301a67391cec0bc3e419bcd06eb19f736a6e9316` |
| `model_quantized.onnx` (Kokoro) | `fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478` |
| `bm_fable.bin` | `f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1` |
