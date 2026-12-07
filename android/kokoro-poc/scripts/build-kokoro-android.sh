#!/usr/bin/env bash
#
# Builds the Daymark Kokoro POC native library for Android arm64-v8a.
#
# Steps:
#   1. clones pguso/kokoro at the pinned commit into rust/.build/kokoro-src (gitignored)
#      and applies Daymark's two source patches:
#        - kokoro-synth-phonemes.patch: prephonemized synthesis entry point
#        - kokoro-loqui-g2p.patch: replace the English Misaki+eSpeak backend
#          with loqui-g2p (MIT, embedded neural OOV model, no eSpeak)
#   2. deletes the upstream eSpeak-derived C translation unit and the now-dead
#      Misaki/eSpeak G2P modules so no GPL phonemization source can be compiled
#   3. cross-compiles daymark-kokoro-jni for aarch64-linux-android with the NDK.
#      English G2P is loqui-g2p (pure Rust); French and Spanish use
#      piper-plus-g2p. ort's download-binaries support provides ONNX Runtime
#      for Android.
#   4. copies libkokoro_jni.so into the Android app, verifies it is arm64 and
#      contains no eSpeak symbols or data
#
# Requirements: rustup with the aarch64-linux-android target, Android NDK 29.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
POC_DIR="$(cd "$HERE/.." && pwd)"
ROOT="$(cd "$POC_DIR/.." && pwd)"
RUST_DIR="$POC_DIR/rust"
BUILD_DIR="$POC_DIR/.build"
# The kokoro-en checkout lives under the Cargo package root (rust/) on purpose:
# Cargo hashes a path dependency by its path relative to the workspace root
# only when it is inside that root; outside it, the absolute checkout path
# feeds every crate's -C metadata/StableCrateId, so symbol names and the
# library bytes changed with the checkout location.
KOKORO_SRC="$RUST_DIR/.build/kokoro-src"
KOKORO_COMMIT="b42bd5cf915163607cb51984cabf273dcf09755e"
NDK="${ANDROID_NDK_HOME:-$HOME/.bubblewrap/android_sdk/ndk/29.0.14206865}"
case "$(uname -s)" in
  Darwin) NDK_HOST_TAG="darwin-x86_64" ;;  # the NDK ships a universal binary under this name
  Linux) NDK_HOST_TAG="linux-x86_64" ;;
  *) echo "error: unsupported build host $(uname -s)" >&2; exit 1 ;;
esac
TOOLCHAIN="$NDK/toolchains/llvm/prebuilt/$NDK_HOST_TAG"
if [ ! -x "$TOOLCHAIN/bin/llvm-ar" ]; then
  echo "error: NDK toolchain not found at $TOOLCHAIN" >&2; exit 1
fi
REPO_ROOT="$(cd "$ROOT/.." && pwd)"
CARGO_HOME_DIR="${CARGO_HOME:-$HOME/.cargo}"
RUSTUP_HOME_DIR="${RUSTUP_HOME:-$HOME/.rustup}"

mkdir -p "$BUILD_DIR"
if [ ! -d "$KOKORO_SRC/.git" ]; then
  git clone https://github.com/pguso/kokoro.git "$KOKORO_SRC"
fi
git -C "$KOKORO_SRC" fetch --depth 1 origin "$KOKORO_COMMIT"
git -C "$KOKORO_SRC" checkout --detach "$KOKORO_COMMIT"
# Start from a pristine pinned tree so repeated builds cannot inherit an old
# patch application or a previously compiled eSpeak source tree.
git -C "$KOKORO_SRC" reset --hard "$KOKORO_COMMIT"
git -C "$KOKORO_SRC" clean -fdq

# Daymark POC-only prephonemized synthesis entry point (French/Spanish).
git -C "$KOKORO_SRC" apply "$HERE/kokoro-synth-phonemes.patch"
# English G2P: loqui-g2p (MIT) replaces Misaki + bundled eSpeak.
git -C "$KOKORO_SRC" apply "$POC_DIR/patches/kokoro-loqui-g2p.patch"

# Remove every GPL or dead G2P translation unit inherited from upstream. The
# loqui-g2p patch replaces src/g2p.rs; the modules below are no longer compiled,
# and en_ipa.c is a copy of eSpeak NG's translation engine (GPL-3.0). Removing
# them makes "no eSpeak in the build" auditable from the checkout alone.
rm -rf "$KOKORO_SRC/src/transcription" "$KOKORO_SRC/src/g2p"
rm -f "$KOKORO_SRC/build.rs"
if grep -RInE 'espeak_rs|espeak-rs|espeak-ng|TextToPhonemes|text_to_phonemes' \
    "$KOKORO_SRC/src" "$KOKORO_SRC/Cargo.toml" 2>/dev/null | grep -v '^Binary'; then
  echo "error: eSpeak phonemization survived the G2P patch" >&2
  exit 1
fi

# kokoro's dependency declaration keeps ort's default features, including
# download-binaries (which supports aarch64-linux-android) and copy-dylibs.
# No Cargo.toml patch is required for the Android build.

export ANDROID_NDK_HOME="$NDK"
export ANDROID_API_LEVEL="26"
export CC_aarch64_linux_android="$TOOLCHAIN/bin/aarch64-linux-android26-clang"
export CXX_aarch64_linux_android="$TOOLCHAIN/bin/aarch64-linux-android26-clang++"
export AR_aarch64_linux_android="$TOOLCHAIN/bin/llvm-ar"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$TOOLCHAIN/bin/aarch64-linux-android26-clang"

# Reproducibility: strip builder-specific absolute paths (checkout location,
# cargo registry, rustup and NDK install dirs) from debug info and panic
# strings, so the library is byte-identical wherever the repo is checked out.
# The linker and archiver are passed by environment above; no absolute paths
# are written into android/.cargo/config.toml any more.
REMAP="--remap-path-prefix=$REPO_ROOT=/daymark --remap-path-prefix=$CARGO_HOME_DIR=/cargo --remap-path-prefix=$RUSTUP_HOME_DIR=/rustup --remap-path-prefix=$NDK=/ndk"
export RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }$REMAP"
PREFIX_MAP="-ffile-prefix-map=$REPO_ROOT=/daymark -ffile-prefix-map=$CARGO_HOME_DIR=/cargo -ffile-prefix-map=$NDK=/ndk"
export CFLAGS_aarch64_linux_android="$PREFIX_MAP" CXXFLAGS_aarch64_linux_android="$PREFIX_MAP"
export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-$(git -C "$REPO_ROOT" log -1 --format=%ct 2>/dev/null || echo 0)}"

cd "$RUST_DIR"
env "CC_aarch64-linux-android=$TOOLCHAIN/bin/aarch64-linux-android26-clang" \
    "CXX_aarch64-linux-android=$TOOLCHAIN/bin/aarch64-linux-android26-clang++" \
    "AR_aarch64-linux-android=$TOOLCHAIN/bin/llvm-ar" \
    cargo build --release --target aarch64-linux-android

RELEASE_DIR="$RUST_DIR/target/aarch64-linux-android/release"
SO="$RELEASE_DIR/libdaymark_kokoro_jni.so"
if [ ! -f "$SO" ]; then
  echo "error: expected native library not found at $SO" >&2
  exit 1
fi

if ! "$TOOLCHAIN/bin/llvm-readelf" -h "$SO" | grep 'AArch64' > /dev/null; then
  echo "error: $SO is not an arm64-v8a ELF binary" >&2
  exit 1
fi

# No eSpeak symbol, API or data-tree reference may be present in the shipped
# library. Match eSpeak-specific names rather than the bare substring, which
# also occurs in ordinary English lexicon entries such as "bespeak".
ESPEAK_PATTERN='espeak_|espeak-ng|espeak-rs|libespeak|TextToPhonemes|text_to_phonemes|phoneme_tab|dict_hashtab|espeak-ng-data'
"$TOOLCHAIN/bin/llvm-nm" -a "$SO" > "$BUILD_DIR/native-symbols.txt"
if grep -Eiq "$ESPEAK_PATTERN" "$BUILD_DIR/native-symbols.txt"; then
  echo "error: $SO still contains eSpeak symbols" >&2
  exit 1
fi
"$TOOLCHAIN/bin/llvm-strings" "$SO" > "$BUILD_DIR/native-strings.txt"
# Fail if any builder path survived the remap (reproducibility gate).
for leaked in "$REPO_ROOT" "$CARGO_HOME_DIR" "$RUSTUP_HOME_DIR" "$NDK"; do
  if grep -Fq "$leaked" "$BUILD_DIR/native-strings.txt"; then
    echo "error: $SO embeds the builder path $leaked" >&2
    exit 1
  fi
done
if grep -Eiq "$ESPEAK_PATTERN" "$BUILD_DIR/native-strings.txt"; then
  echo "error: $SO still contains eSpeak strings/data" >&2
  exit 1
fi

# ONNX Runtime is statically linked and the remaining Rust library is pure
# Rust, so libc++_shared.so is only needed when the NDK runtime contributes
# C++ objects. Copy it when the ELF declares it.
needs_libcxx() {
  "$TOOLCHAIN/bin/llvm-readelf" -d "$1" | grep -q 'libc++_shared.so'
}
CXX_SHARED="$TOOLCHAIN/sysroot/usr/lib/aarch64-linux-android/libc++_shared.so"

copy_libs() {
  local target="$1"
  mkdir -p "$target"
  cp "$RELEASE_DIR/libdaymark_kokoro_jni.so" "$target/libkokoro_jni.so"
  if needs_libcxx "$RELEASE_DIR/libdaymark_kokoro_jni.so"; then
    if [ ! -f "$CXX_SHARED" ]; then
      echo "error: libc++_shared.so not found in the NDK sysroot" >&2
      exit 1
    fi
    cp "$CXX_SHARED" "$target/libc++_shared.so"
  else
    rm -f "$target/libc++_shared.so"
  fi
  ls -la "$target"
}

# TWA shell (rollback point).
copy_libs "$ROOT/app/src/main/jniLibs/arm64-v8a"

# Capacitor shell: the local DaymarkVoice plugin module packages the libraries.
CAPACITOR_MODULE="$ROOT/../artifacts/weather-app/android/daymark-voice"
CAPACITOR_JNI_LIBS="$CAPACITOR_MODULE/src/main/jniLibs/arm64-v8a"
if [ ! -d "$CAPACITOR_MODULE" ]; then
  echo "error: Capacitor DaymarkVoice plugin module not found at $CAPACITOR_MODULE" >&2
  exit 1
fi
copy_libs "$CAPACITOR_JNI_LIBS"

# The English G2P lexicons and neural weights are embedded in the JNI library;
# there is no espeak-ng-data tree to package or copy at runtime.
echo "ok: English G2P is loqui-g2p (embedded data); no eSpeak in $SO"
