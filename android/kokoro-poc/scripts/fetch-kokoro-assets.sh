#!/usr/bin/env bash
# Fetch the production Kokoro model and the pinned voice files.
# Build-time only; runtime is fully offline.
#
# Scope: V2.5.0 is English-only (owner decision OD-3). Only the English voice
# (bm_fable) is staged by default, so the shipped APK/AAB carries no French or
# Spanish voice payload and no redistribution obligation for those files. The
# other two voices are pinned below and can be staged explicitly for the
# V2.5.1 multilingual work:
#
#   KOKORO_VOICES="bm_fable ff_siwis em_alex" android/kokoro-poc/scripts/fetch-kokoro-assets.sh
#
# Anything outside the pinned set is rejected: the pins are the only accepted
# digests, so an unknown or misspelled name fails closed instead of silently
# staging nothing.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
CAPACITOR_MODULE="$REPO/artifacts/weather-app/android/daymark-voice"
ASSETS="$CAPACITOR_MODULE/src/main/assets/kokoro"
# Pinned to an immutable Hugging Face commit (not the moving "main" ref) so the
# fetch stays reproducible; the per-file SHA-256 pins below still fail closed.
KOKORO_HF_REVISION="1939ad2a8e416c0acfeecc08a694d14ef25f2231"
BASE="https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/$KOKORO_HF_REVISION"
MODEL_SHA256="fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478"
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
check() {
  local file="$1" expected="$2" actual
  actual="$(sha256 "$file" | awk '{print $1}')"
  if [ "$actual" != "$expected" ]; then
    echo "checksum mismatch for $file: $actual != $expected" >&2; exit 1
  fi
  echo "ok: $file"
}
voice_pin() {
  case "$1" in
    bm_fable) echo "f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1" ;;
    ff_siwis) echo "a35f5675ad08948e326ae75fd0ea16ba5d0042e4f76b5f3d1df77d0a48c54861" ;;
    em_alex)  echo "27809e9eafdcbcfff90a3016c697568676531de2a2c39cee29c96c7bd6b83e95" ;;
    *) echo "" ;;
  esac
}

# English-only by default (OD-3). De-duplicated, order preserved.
VOICES=()
for voice in ${KOKORO_VOICES:-bm_fable}; do
  case "$voice" in
    bm_fable|ff_siwis|em_alex) ;;
    *) echo "error: unsupported Kokoro voice '$voice' (pinned: bm_fable, ff_siwis, em_alex)" >&2; exit 1 ;;
  esac
  case " ${VOICES[*]-} " in
    *" $voice "*) ;;
    *) VOICES+=("$voice") ;;
  esac
done
if [ "${#VOICES[@]}" -eq 0 ]; then
  echo "error: KOKORO_VOICES selected no voice; the engine needs at least bm_fable" >&2; exit 1
fi
case " ${VOICES[*]} " in
  *" bm_fable "*) ;;
  *) echo "error: KOKORO_VOICES must include bm_fable; KokoroLocalTtsEngine pins the English voice" >&2; exit 1 ;;
esac

if [ ! -d "$CAPACITOR_MODULE" ]; then
  echo "error: Capacitor DaymarkVoice plugin module not found at $CAPACITOR_MODULE" >&2; exit 1
fi
mkdir -p "$ASSETS"
curl -fsSL --retry 3 -o "$ASSETS/model_quantized.onnx" "$BASE/onnx/model_quantized.onnx"
for voice in "${VOICES[@]}"; do
  curl -fsSL --retry 3 -o "$ASSETS/$voice.bin" "$BASE/voices/$voice.bin"
done
check "$ASSETS/model_quantized.onnx" "$MODEL_SHA256"
for voice in "${VOICES[@]}"; do
  check "$ASSETS/$voice.bin" "$(voice_pin "$voice")"
done
# Voices that are pinned but not staged must not linger from an earlier wide
# fetch, otherwise the "English-only" build silently ships them again. Removal
# is limited to the two known optional voices.
for voice in ff_siwis em_alex; do
  case " ${VOICES[*]} " in
    *" $voice "*) ;;
    *)
      if [ -f "$ASSETS/$voice.bin" ]; then
        rm -f "$ASSETS/$voice.bin"
        echo "removed unselected voice: $ASSETS/$voice.bin"
      fi
      ;;
  esac
done
# Record bare file names, not builder paths: SHA256SUMS is packaged into the
# APK/AAB, so an absolute path would leak the build directory and make the
# output depend on where the repo was checked out. It lists exactly what was
# staged, so it cannot claim files that are not in the package.
(
  cd "$ASSETS"
  sha256 model_quantized.onnx "${VOICES[@]/%/.bin}" > SHA256SUMS
)
echo "synced Kokoro assets (${VOICES[*]}): $ASSETS"
