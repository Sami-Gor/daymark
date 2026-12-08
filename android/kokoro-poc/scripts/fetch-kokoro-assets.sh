#!/usr/bin/env bash
# Fetch the production multilingual Kokoro model and all three pinned voices.
# Build-time only; runtime is fully offline.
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
if [ ! -d "$CAPACITOR_MODULE" ]; then
  echo "error: Capacitor DaymarkVoice plugin module not found at $CAPACITOR_MODULE" >&2; exit 1
fi
mkdir -p "$ASSETS"
curl -fsSL --retry 3 -o "$ASSETS/model_quantized.onnx" "$BASE/onnx/model_quantized.onnx"
for voice in bm_fable ff_siwis em_alex; do
  curl -fsSL --retry 3 -o "$ASSETS/$voice.bin" "$BASE/voices/$voice.bin"
done
check "$ASSETS/model_quantized.onnx" "$MODEL_SHA256"
check "$ASSETS/bm_fable.bin" "f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1"
check "$ASSETS/ff_siwis.bin" "a35f5675ad08948e326ae75fd0ea16ba5d0042e4f76b5f3d1df77d0a48c54861"
check "$ASSETS/em_alex.bin" "27809e9eafdcbcfff90a3016c697568676531de2a2c39cee29c96c7bd6b83e95"
# Record bare file names, not builder paths: SHA256SUMS is packaged into the
# APK/AAB, so an absolute path would leak the build directory and make the
# output depend on where the repo was checked out.
(cd "$ASSETS" && sha256 model_quantized.onnx bm_fable.bin ff_siwis.bin em_alex.bin > SHA256SUMS)
echo "synced production multilingual assets: $ASSETS"