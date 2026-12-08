#!/usr/bin/env bash
#
# Deterministically stage the Kokoro V2.5.0 assets into DaymarkVoice.
#
# The binaries are never committed (see daymark-voice/.gitignore); this script
# is how a clean checkout gets them, and it refuses to stage anything whose
# digest does not match the checked-in manifest. "Refuses stale files" means:
#
#   * a source file whose SHA-256 differs from the pin is rejected before any
#     byte is copied (no silently upgrading to a newer model/voice/lib);
#   * copies are written to <name>.part and renamed, so an interrupted run can
#     never leave a half-written file that a later run treats as valid;
#   * after copying, every destination is re-hashed against the manifest;
#   * files already staged in jniLibs/arm64-v8a that are NOT pinned are removed
#     (they would otherwise ship unverified) unless --keep-unpinned is given.
#
# Usage:
#   tools/stage-kokoro-assets.sh --assets <dir with model_quantized.onnx, *.bin> \
#                                --libs   <dir with libkokoro_jni.so, libc++_shared.so> \
#                                [--dry-run] [--keep-unpinned]
#
# Typical invocation on this workstation:
#   tools/stage-kokoro-assets.sh \
#     --assets /Volumes/T5Backup/DAYMARK-V25-RECOVERY/ws3-validation/kokoro-check/assets/kokoro \
#     --libs   /Volumes/T5Backup/DAYMARK-V25-FINAL-CLOSEOUT/apk/work/apk/lib/arm64-v8a
#
# Exit status: 0 on success, 1 on any missing/mismatched input, 2 on usage error.
# See KOKORO-ASSETS-PROVENANCE.md for where each file comes from.

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MODULE="$(cd "$HERE/.." && pwd)"
ASSETS_DIR=""
LIBS_DIR=""
DRY_RUN=0
KEEP_UNPINNED=0

usage() {
    sed -n '2,34p' "$0" | sed 's/^# \{0,1\}//'
    exit "${1:-0}"
}

while [ $# -gt 0 ]; do
    case "$1" in
        --assets) ASSETS_DIR="$2"; shift 2 ;;
        --assets=*) ASSETS_DIR="${1#*=}"; shift ;;
        --libs) LIBS_DIR="$2"; shift 2 ;;
        --libs=*) LIBS_DIR="${1#*=}"; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        --keep-unpinned) KEEP_UNPINNED=1; shift ;;
        -h|--help) usage 0 ;;
        *) echo "error: unknown argument: $1" >&2; usage 2 ;;
    esac
done

[ -n "$ASSETS_DIR" ] || { echo "error: --assets is required" >&2; usage 2; }
[ -n "$LIBS_DIR" ] || { echo "error: --libs is required" >&2; usage 2; }
[ -d "$ASSETS_DIR" ] || { echo "error: --assets directory not found: $ASSETS_DIR" >&2; exit 1; }
[ -d "$LIBS_DIR" ] || { echo "error: --libs directory not found: $LIBS_DIR" >&2; exit 1; }

MANIFEST="$MODULE/kokoro-assets.sha256"
OPTIONAL_MANIFEST="$MODULE/kokoro-assets-optional.sha256"
[ -f "$MANIFEST" ] || { echo "error: manifest missing: $MANIFEST" >&2; exit 1; }

if [ -x /usr/bin/shasum ]; then
    SHA256() { /usr/bin/shasum -a 256 "$1" | awk '{print $1}'; }
else
    SHA256() { sha256sum "$1" | awk '{print $1}'; }
fi

ERRORS=0
fail() { printf 'error: %s\n' "$*" >&2; ERRORS=$((ERRORS + 1)); }

# Returns the pinned digest for a module-relative path, or empty.
pinned_digest() {
    awk -v p="$1" '$0 !~ /^#/ && $2 == p { print $1; exit }' "$MANIFEST"
}

optional_digest() {
    [ -f "$OPTIONAL_MANIFEST" ] || return 0
    awk -v p="$1" '$0 !~ /^#/ && $2 == p { print $1; exit }' "$OPTIONAL_MANIFEST"
}

# stage <source file> <destination> <expected digest> [label]
stage() {
    src="$1"; dst="$2"; expected="$3"; label="${4:-}"
    if [ ! -f "$src" ]; then
        fail "$label source missing: $src"
        return 1
    fi
    size="$(wc -c < "$src" | tr -d ' ')"
    if [ "$size" = "0" ]; then
        fail "$label source is empty: $src"
        return 1
    fi
    actual="$(SHA256 "$src")"
    if [ "$actual" != "$expected" ]; then
        fail "$label stale or corrupt source: $src
       expected $expected
       found    $actual ($size bytes)
       Refusing to stage bytes that do not match $MANIFEST."
        return 1
    fi
    if [ "$DRY_RUN" -eq 1 ]; then
        printf 'would stage: %s <- %s (%s bytes, %s)\n' "$dst" "$src" "$size" "$actual"
        return 0
    fi
    mkdir -p "$(dirname "$dst")"
    tmp="$dst.part"
    cp -f "$src" "$tmp"
    mv -f "$tmp" "$dst"
    copied="$(SHA256 "$dst")"
    if [ "$copied" != "$expected" ]; then
        fail "$label destination verification failed after copy: $dst ($copied)"
        return 1
    fi
    printf 'staged: %s (%s bytes, %s)\n' "$dst" "$size" "$copied"
    return 0
}

printf 'module   : %s\n' "$MODULE"
printf 'assets   : %s\n' "$ASSETS_DIR"
printf 'libs     : %s\n' "$LIBS_DIR"
[ "$DRY_RUN" -eq 1 ] && printf 'mode     : dry-run (nothing is written)\n' || true

# --- required entries -------------------------------------------------------
while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    digest="$(printf '%s' "$line" | awk '{print $1}')"
    path="$(printf '%s' "$line" | awk '{print $2}')"
    printf '%s' "$digest" | grep -Eq '^[0-9a-f]{64}$' || { fail "malformed manifest line: $line"; continue; }

    case "$path" in
        src/main/jniLibs/*)
            stage "$LIBS_DIR/$(basename "$path")" "$MODULE/$path" "$digest" "$(basename "$path"):" || true
            ;;
        src/main/assets/*)
            stage "$ASSETS_DIR/$(basename "$path")" "$MODULE/$path" "$digest" "$(basename "$path"):" || true
            ;;
        *)
            fail "manifest entry is neither jniLibs nor assets: $path"
            ;;
    esac
done < "$MANIFEST"

# --- optional entries (never fatal when absent) -----------------------------
if [ -f "$OPTIONAL_MANIFEST" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in ''|'#'*) continue ;; esac
        digest="$(printf '%s' "$line" | awk '{print $1}')"
        path="$(printf '%s' "$line" | awk '{print $2}')"
        printf '%s' "$digest" | grep -Eq '^[0-9a-f]{64}$' || continue
        src="$ASSETS_DIR/$(basename "$path")"
        if [ ! -f "$src" ]; then
            printf 'note: optional voice not staged (absent from source): %s\n' "$(basename "$path")"
            continue
        fi
        stage "$src" "$MODULE/$path" "$digest" "$(basename "$path") (optional):" || true
    done < "$OPTIONAL_MANIFEST"
fi

# --- unpinned leftovers in jniLibs ----------------------------------------
JNI_DIR="$MODULE/src/main/jniLibs/arm64-v8a"
if [ -d "$JNI_DIR" ]; then
    for existing in "$JNI_DIR"/*; do
        [ -f "$existing" ] || continue
        base="$(basename "$existing")"
        case "$base" in ._*|*.part) continue ;; esac
        if [ -z "$(pinned_digest "src/main/jniLibs/arm64-v8a/$base")" ]; then
            if [ "$KEEP_UNPINNED" -eq 1 ]; then
                printf 'note: keeping unpinned library (--keep-unpinned): %s\n' "$base"
            elif [ "$DRY_RUN" -eq 1 ]; then
                printf 'would remove unpinned library: %s\n' "$JNI_DIR/$base"
            else
                rm -f "$existing"
                printf 'removed unpinned library that would have shipped unverified: %s\n' "$base"
            fi
        fi
    done
fi

# --- final verification ----------------------------------------------------
if [ "$DRY_RUN" -eq 1 ]; then
    [ "$ERRORS" -eq 0 ] || { printf '\n%d error(s); nothing was staged.\n' "$ERRORS" >&2; exit 1; }
    printf 'dry-run clean: every required source matches the manifest.\n'
    exit 0
fi

if [ "$ERRORS" -ne 0 ]; then
    printf '\n%d error(s) while staging; the destination may be incomplete and\n' "$ERRORS" >&2
    printf 'verifyKokoroReleaseAssets will still fail closed. See KOKORO-ASSETS-PROVENANCE.md.\n' >&2
    exit 1
fi

if ! "$HERE/verify-kokoro-assets.sh" --module "$MODULE"; then
    printf 'staging finished but verification failed; do not build.\n' >&2
    exit 1
fi
printf 'staging complete and verified.\n'
