# Kokoro asset provenance (V2.5.0)

The Kokoro assets DaymarkVoice packages are **not committed**. They are
reproduced from the sources below, recorded in
[`kokoro-assets.sha256`](kokoro-assets.sha256) (the two downloads, required
byte for byte), [`kokoro-natives.sha256`](kokoro-natives.sha256) (the two build
outputs, required to be present and to be real AArch64 ELF; the recorded
digests are provenance, not a condition — see that file's header) and
[`kokoro-assets-optional.sha256`](kokoro-assets-optional.sha256) (the French and
Spanish voices, not gated in 2.5.0).

## Expected locations

| File | Staged location (this module) | Packaged as | Gate |
| --- | --- | --- | --- |
| `libkokoro_jni.so` | `src/main/jniLibs/arm64-v8a/libkokoro_jni.so` | `lib/arm64-v8a/libkokoro_jni.so` | required (presence + AArch64 ELF) |
| `libc++_shared.so` | `src/main/jniLibs/arm64-v8a/libc++_shared.so` | `lib/arm64-v8a/libc++_shared.so` | required (presence + AArch64 ELF) |
| `model_quantized.onnx` | `src/main/assets/kokoro/model_quantized.onnx` | `assets/kokoro/model_quantized.onnx` | required |
| `bm_fable.bin` (English) | `src/main/assets/kokoro/bm_fable.bin` | `assets/kokoro/bm_fable.bin` | required |
| `ff_siwis.bin` (French) | `src/main/assets/kokoro/ff_siwis.bin` | `assets/kokoro/ff_siwis.bin` | optional (OD-3) |
| `em_alex.bin` (Spanish) | `src/main/assets/kokoro/em_alex.bin` | `assets/kokoro/em_alex.bin` | optional (OD-3) |

In an AAB the same entries live under `base/` (`base/lib/arm64-v8a/...`,
`base/assets/kokoro/...`); the archive gate accepts both layouts.

`src/main/assets/kokoro/` and `src/main/jniLibs/` are gitignored, so a fresh
clone has no Kokoro engine at all.

## Where the bytes come from

* **Model and voices** — the pinned Hugging Face release
  `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main`
  (`onnx/model_quantized.onnx`, `voices/<voice>.bin`), downloaded and verified
  by `android/kokoro-poc/scripts/fetch-kokoro-assets.sh`. The digests in that
  script and in this module's manifests are the same values;
  `KokoroLocalTtsEngine` enforces the model and English-voice digests again at
  runtime before copying them out of the APK.
* **`libkokoro_jni.so` and `libc++_shared.so`** — built by
  `android/kokoro-poc/scripts/build-kokoro-android.sh` (Rust `pguso/kokoro`
  checkout with the loqui-g2p patch, ONNX Runtime 1.28.0 statically linked,
  NDK 29). `libc++_shared.so` is copied from the NDK sysroot
  (`<toolchain>/sysroot/usr/lib/aarch64-linux-android/libc++_shared.so`) only
  when the ELF declares the dependency.

  These are **build outputs**, so their bytes depend on the host image even
  with the same pinned sources: exact-SHA run `48150554619` produced
  `libc++_shared.so` `0c52cfab…` from the pinned NDK revision where the local
  build produced `c4c2fe5c…`. `kokoro-natives.sha256` therefore records the
  reference digests without making them a release condition; what the gates
  enforce is presence, non-emptiness and a real little-endian AArch64 ELF, in
  the staging tree and inside every produced APK/AAB. The digest that actually
  shipped is written into `BUILD-PROVENANCE.txt` and `SHA256SUMS` next to the
  retained artifacts by `scripts/ci/verify_android_package.py stage`.

## How to stage

```
cd artifacts/weather-app/android/daymark-voice
tools/stage-kokoro-assets.sh \
  --assets <dir containing model_quantized.onnx and *.bin> \
  --libs   <dir containing libkokoro_jni.so and libc++_shared.so>
```

The script verifies every source digest **before** copying, writes through
`*.part` + rename, re-verifies the destination, and removes unpinned leftovers
from `jniLibs/arm64-v8a` (they would otherwise ship unverified). `--dry-run`
checks without writing.

## How it is enforced

* `:daymark-voice:verifyKokoroReleaseAssets` (wired into `assemble*`,
  `bundleRelease`/`bundleDebug` and `lintVitalRelease` of this module and of
  `:app`; deliberately not into `pre*Build` or `package*Resources`, which would
  put the ~93 MB payload in front of every unit test) fails the build when a
  pinned download is missing, empty, or has a different digest, when the
  manifest is malformed or missing, when the manifest disagrees with the digests
  `KokoroLocalTtsEngine` enforces, when a native library listed in
  `kokoro-natives.sha256` is missing, empty or not a little-endian AArch64 ELF,
  or when the required entries are absent from a manifest.
* `:daymark-voice:verifyKokoroArchiveAssets` (finalizer of `assemble*` and
  `bundle*` of `:app`) opens the produced APK/AAB and
  fails when the native libraries or Kokoro assets are absent, when the two
  asset entries do not match their digests byte for byte, when a native entry is
  not a little-endian AArch64 ELF, when a packed native library is larger than
  the staged one, or when the artifact carries native libraries for another ABI.
* `tools/verify-kokoro-assets.sh` performs the same checks offline (and on an
  already-built artifact with `--archive <file>`); CI can run it without Gradle.

Why the archive gate does not compare native-library digests: release builds set
`ndk.debugSymbolLevel 'SYMBOL_TABLE'`, so AGP strips the packaged `.so` and its
bytes legitimately differ from the staged file. Presence, ELF class/machine and
the "never larger than staged" invariant are the checks that survive stripping.

## Failure mode this prevents

`KokoroLocalTtsEngine` has

```java
static {
    System.loadLibrary("kokoro_jni");
}
```

and `DaymarkVoicePlugin.load()` does `new KokoroLocalTtsEngine(context)`. A build
without `libkokoro_jni.so` therefore installs and launches normally and then
throws `UnsatisfiedLinkError` when the engine class is initialised. These gates
turn that launch crash into a build failure.

## Recorded provenance of the currently staged bytes (2026-12-08)

Every digest below was recomputed on the staging host, not copied from an
earlier report. `tools/verify-kokoro-assets.sh` passes on the staged tree and
on the packaged artifacts listed here.

| Staged file | SHA-256 | Bytes | Where these bytes were taken from |
| --- | --- | --- | --- |
| `libkokoro_jni.so` | `0369e9b332fee8121715f63ae269dea9cf65d47f200009f9892912e4ff283b3d` | 67 288 448 | `DAYMARK-V25-FINAL-CLOSEOUT/apk/work/apk/lib/arm64-v8a/`, byte-identical to `lib/arm64-v8a/libkokoro_jni.so` inside `DAYMARK-V25-RECOVERY/ws3-validation/DAYMARK-v25-complete-validation-debug.aligned.apk` |
| `libc++_shared.so` | `c4c2fe5cbcb1fba0003a31fc7ab29a9bb12df6cc187ec45a806462540e83d93b` | 1 374 336 | same two locations |
| `model_quantized.onnx` | `fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478` | 92 361 116 | `DAYMARK-V25-RECOVERY/ws3-validation/kokoro-check/assets/kokoro/` (Hugging Face `onnx-community/Kokoro-82M-v1.0-ONNX` pin enforced by `fetch-kokoro-assets.sh`) |
| `bm_fable.bin` | `f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1` | 522 240 | same |
| `ff_siwis.bin` (optional) | `a35f5675ad08948e326ae75fd0ea16ba5d0042e4f76b5f3d1df77d0a48c54861` | 522 240 | same |
| `em_alex.bin` (optional) | `27809e9eafdcbcfff90a3016c697568676531de2a2c39cee29c96c7bd6b83e95` | 522 240 | same |

### Native-library provenance caveat (open)

The pinned `libkokoro_jni.so` **cannot be traced to a reproducible build on this
host**. `android/kokoro-poc/scripts/build-kokoro-android.sh` is the intended
producer, but no `.build/` tree, no Rust `target/aarch64-linux-android/`
directory, and no NDK 29 toolchain exist here, so the script was not (and on
this machine could not be) re-run. The pin is therefore an *artifact* lineage,
not a *source* lineage.

The estate contains several distinct unstripped builds of the same library,
which is why the pin must be treated as a specific binary rather than "latest":

| SHA-256 | Bytes | Location | Stripped |
| --- | --- | --- | --- |
| `0369e9b3…` (pinned) | 67 288 448 | FINAL-CLOSEOUT APK extract; Dec-2 validation APK | no |
| `ab9ad7a0…` | 67 288 472 | `DAYMARK-V25-T5-WORK/src/…/jniLibs/arm64-v8a/`, `RECOVERY/worktrees/v25-webview-fix/…` | no |
| `5bdb2ddd…` | 42 033 064 | packaged `base/lib/` of the Dec-7 release-candidate AAB and `ws3-validation/tmp/libs/` | yes (AGP) |
| `03edd145…` | 60 886 168 | `Daymark/03-local-assets/…` (Sep 13 build) | no |
| `a6e3daa7…` | — | `Daymark/local-residue-20261127/…` | no |

Rebuilding from `build-kokoro-android.sh` on a host with NDK 29 is the action
that would turn the pin into a reproducible one; until then, replacing the
staged library means updating `kokoro-assets.sha256` deliberately.

### Why the gate is not theoretical

The Dec-7 release candidate
(`RECOVERY/release-v25-build-20261207/daymark-v25-candidate-release.aab`, 547 MB)
contains `base/lib/arm64-v8a/libkokoro_jni.so` but **zero** `assets/kokoro/*`
entries: `assets/kokoro/` is gitignored, so a build from a clean checkout
silently shipped an app with no model and no voice. `tools/verify-kokoro-assets.sh
--archive` and `verifyKokoroArchiveAssets` both fail on it. The Dec-2 validation
APK, built from a tree where the assets were staged, passes.
