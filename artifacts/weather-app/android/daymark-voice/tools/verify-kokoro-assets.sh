#!/usr/bin/env bash
#
# Verify the Kokoro staging directory and/or a packaged APK/AAB against
# daymark-voice/kokoro-assets.sha256 (byte-pinned model + English voice) and
# daymark-voice/kokoro-natives.sha256 (native libs: presence + AArch64 ELF,
# recorded build digests).
#
# This is the offline/CI counterpart of the Gradle gates
# (:daymark-voice:verifyKokoroReleaseAssets / verifyKokoroArchiveAssets). Both
# read the same manifest, so they cannot disagree about what is expected.
#
# Usage:
#   tools/verify-kokoro-assets.sh                     # verify the staging dir
#   tools/verify-kokoro-assets.sh --archive a.apk     # also verify an artifact
#   tools/verify-kokoro-assets.sh --archive a.aab --archive b.apk
#   tools/verify-kokoro-assets.sh --module <daymark-voice dir>
#   tools/verify-kokoro-assets.sh --staging-only      # skip archive checks
#
# Exit status: 0 when everything matches, 1 on any missing file, empty file,
# digest mismatch, missing archive entry, non-AArch64 library, or non-arm64 ABI
# directory in the artifact. It never "passes with warnings".
#
# Portable to bash 3.2 (macOS /bin/bash): no mapfile, no associative arrays,
# no `wait -n`.

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MODULE="$(cd "$HERE/.." && pwd)"
ARCHIVES=""
QUIET=0

usage() {
    sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
    exit "${1:-0}"
}

while [ $# -gt 0 ]; do
    case "$1" in
        --module) MODULE="$2"; shift 2 ;;
        --module=*) MODULE="${1#*=}"; shift ;;
        --archive) ARCHIVES="${ARCHIVES}${2}"$'\n'; shift 2 ;;
        --archive=*) ARCHIVES="${ARCHIVES}${1#*=}"$'\n'; shift ;;
        --quiet) QUIET=1; shift ;;
        -h|--help) usage 0 ;;
        *) echo "error: unknown argument: $1" >&2; usage 2 ;;
    esac
done

MODULE="$(cd "$MODULE" && pwd)"
# Byte-pinned downloads (model + English voice).
MANIFEST="$MODULE/kokoro-assets.sha256"
# Build outputs (libkokoro_jni.so, libc++_shared.so): presence + AArch64 ELF is
# the requirement, the recorded digest is provenance. See the file header.
NATIVES_MANIFEST="$MODULE/kokoro-natives.sha256"
PROBLEMS=0

say() { [ "$QUIET" -eq 1 ] || printf '%s\n' "$*"; }
problem() { printf 'FAIL: %s\n' "$*" >&2; PROBLEMS=$((PROBLEMS + 1)); }

if [ -x /usr/bin/shasum ]; then
    SHA256() { /usr/bin/shasum -a 256 "$1" | awk '{print $1}'; }
    SHA256_STDIN() { /usr/bin/shasum -a 256 | awk '{print $1}'; }
elif command -v sha256sum >/dev/null 2>&1; then
    SHA256() { sha256sum "$1" | awk '{print $1}'; }
    SHA256_STDIN() { sha256sum | awk '{print $1}'; }
else
    echo "error: neither shasum nor sha256sum is available" >&2
    exit 2
fi

for required_manifest in "$MANIFEST" "$NATIVES_MANIFEST"; do
    if [ ! -f "$required_manifest" ]; then
        echo "error: manifest missing: $required_manifest" >&2
        exit 1
    fi
done

# ---------------------------------------------------------------------------
# 1. Staging directory.
# ---------------------------------------------------------------------------
say "manifest: $MANIFEST"
say "module  : $MODULE"

ENTRY_COUNT=0
while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
        ''|'#'*) continue ;;
    esac
    digest="$(printf '%s' "$line" | awk '{print $1}')"
    path="$(printf '%s' "$line" | awk '{print $2}')"
    if ! printf '%s' "$digest" | grep -Eq '^[0-9a-f]{64}$'; then
        problem "malformed manifest entry (no lowercase sha256): $line"
        continue
    fi
    if [ -z "$path" ]; then
        problem "malformed manifest entry (no path): $line"
        continue
    fi
    case "$path" in
        /*|*..*) problem "manifest path must stay inside the module: $path"; continue ;;
    esac
    ENTRY_COUNT=$((ENTRY_COUNT + 1))
    target="$MODULE/$path"
    if [ ! -f "$target" ]; then
        problem "$path: missing (expected at $target)"
        continue
    fi
    size="$(wc -c < "$target" | tr -d ' ')"
    if [ "$size" = "0" ]; then
        problem "$path: empty file at $target"
        continue
    fi
    actual="$(SHA256 "$target")"
    if [ "$actual" != "$digest" ]; then
        problem "$path: SHA-256 mismatch, expected $digest, found $actual ($size bytes)"
        continue
    fi
    say "ok: $path ($digest, $size bytes)"
done < "$MANIFEST"

if [ "$ENTRY_COUNT" -eq 0 ]; then
    problem "no entries in $MANIFEST; the gate refuses to pass vacuously"
fi

# Native libraries: presence, non-empty, a real AArch64 ELF. The recorded
# digest is reported; a difference is not a failure (a .so is a build output,
# and the same pinned toolchain produces different bytes on a different host).
NATIVE_COUNT=0
while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
        ''|'#'*) continue ;;
    esac
    digest="$(printf '%s' "$line" | awk '{print $1}')"
    path="$(printf '%s' "$line" | awk '{print $2}')"
    if ! printf '%s' "$digest" | grep -Eq '^[0-9a-f]{64}$' || [ -z "$path" ]; then
        problem "malformed native entry in $NATIVES_MANIFEST: $line"
        continue
    fi
    case "$path" in
        src/main/jniLibs/*) ;;
        *) problem "native entry is not under src/main/jniLibs: $path"; continue ;;
    esac
    NATIVE_COUNT=$((NATIVE_COUNT + 1))
    target="$MODULE/$path"
    if [ ! -f "$target" ]; then
        problem "$path: missing (expected at $target)"
        continue
    fi
    size="$(wc -c < "$target" | tr -d ' ')"
    if [ "$size" = "0" ]; then
        problem "$path: empty file at $target"
        continue
    fi
    header="$(set +o pipefail; head -c 20 "$target" | od -An -v -tx1 | tr '\n' ' ' | tr -s ' ' | sed 's/^ //; s/ $//')"
    magic="$(printf '%s' "$header" | cut -d' ' -f1-4)"
    cls="$(printf '%s' "$header" | cut -d' ' -f5)"
    data="$(printf '%s' "$header" | cut -d' ' -f6)"
    machine="$(printf '%s' "$header" | cut -d' ' -f19-20 | tr -d ' ')"
    if [ "$magic" != "7f 45 4c 46" ] || [ "$cls" != "02" ] || [ "$data" != "01" ] || [ "$machine" != "b700" ]; then
        problem "$path: not a 64-bit little-endian AArch64 ELF (magic='$magic' class='$cls' data='$data' machine='$machine')"
        continue
    fi
    actual="$(SHA256 "$target")"
    if [ "$actual" = "$digest" ]; then
        say "ok: $path (AArch64 ELF, $size bytes, matches the recorded build digest)"
    else
        say "ok: $path (AArch64 ELF, $size bytes, sha256 $actual; recorded reference $digest - recorded, not required)"
    fi
done < "$NATIVES_MANIFEST"
if [ "$NATIVE_COUNT" -eq 0 ]; then
    problem "no native entries in $NATIVES_MANIFEST; the gate refuses to pass vacuously"
fi

# Anything else sitting in jniLibs/arm64-v8a ships unverified.
JNI_DIR="$MODULE/src/main/jniLibs/arm64-v8a"
if [ -d "$JNI_DIR" ]; then
    for extra in "$JNI_DIR"/*; do
        [ -f "$extra" ] || continue
        base="$(basename "$extra")"
        case "$base" in ._*) continue ;; esac
        rel="src/main/jniLibs/arm64-v8a/$base"
        if ! awk -v p="$rel" '$0 !~ /^#/ && $2 == p { found = 1 } END { exit !found }' "$NATIVES_MANIFEST"; then
            printf 'note: unpinned native library also staged and packaged unverified: %s (%s bytes)\n' \
                "$rel" "$(wc -c < "$extra" | tr -d ' ')" >&2
        fi
    done
fi

# ---------------------------------------------------------------------------
# 2. Packaged artifacts.
# ---------------------------------------------------------------------------
entry_in_archive() {
    # $1 archive, $2 entry name; exit 0 when the entry exists.
    unzip -Z1 "$1" 2>/dev/null | grep -Fxq "$2"
}

check_archive() {
    archive="$1"
    if [ ! -f "$archive" ]; then
        problem "archive not found: $archive"
        return
    fi
    if ! unzip -Z1 "$archive" >/dev/null 2>&1; then
        problem "$archive: cannot be opened as a zip archive"
        return
    fi
    entries="$(unzip -Z1 "$archive" 2>/dev/null)"
    say "archive : $archive ($(wc -c < "$archive" | tr -d ' ') bytes)"

    for archive_manifest in "$MANIFEST" "$NATIVES_MANIFEST"; do
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            ''|'#'*) continue ;;
        esac
        digest="$(printf '%s' "$line" | awk '{print $1}')"
        path="$(printf '%s' "$line" | awk '{print $2}')"
        case "$digest" in
            *[!0-9a-f]*) continue ;;
        esac
        [ "${#digest}" -eq 64 ] || continue
        [ -n "$path" ] || continue

        case "$path" in
            src/main/jniLibs/*)
                rel="${path#src/main/jniLibs/}"
                found=""
                for candidate in "lib/$rel" "base/lib/$rel"; do
                    if printf '%s\n' "$entries" | grep -Fxq "$candidate"; then
                        found="$candidate"; break
                    fi
                done
                if [ -z "$found" ]; then
                    problem "$archive: missing lib/$rel (or base/lib/$rel)"
                    continue
                fi
                # Native libraries are stripped for release builds, so the
                # contract is presence + a real AArch64 ELF, not the staged digest.
                header="$(set +o pipefail; unzip -p "$archive" "$found" 2>/dev/null \
                    | head -c 20 | od -An -v -tx1 | tr '\n' ' ' | tr -s ' ' \
                    | sed 's/^ //; s/ $//')"
                magic="$(printf '%s' "$header" | cut -d' ' -f1-4)"
                machine="$(printf '%s' "$header" | cut -d' ' -f19-20 | tr -d ' ')"
                if [ "$magic" != "7f 45 4c 46" ] || [ "$machine" != "b700" ]; then
                    problem "$archive: $found is not a little-endian AArch64 ELF (magic='$magic' machine='$machine')"
                    continue
                fi
                packed="$(unzip -l "$archive" "$found" 2>/dev/null | awk 'NR==4 {print $1}')"
                say "ok: $archive:$found (AArch64 ELF, ${packed:-?} bytes packed)"
                ;;
            src/main/assets/*)
                rel="${path#src/main/assets/}"
                found=""
                for candidate in "assets/$rel" "base/assets/$rel"; do
                    if printf '%s\n' "$entries" | grep -Fxq "$candidate"; then
                        found="$candidate"; break
                    fi
                done
                if [ -z "$found" ]; then
                    problem "$archive: missing assets/$rel (or base/assets/$rel)"
                    continue
                fi
                actual="$(unzip -p "$archive" "$found" 2>/dev/null | SHA256_STDIN)"
                if [ "$actual" != "$digest" ]; then
                    problem "$archive: $found has SHA-256 $actual, expected $digest"
                    continue
                fi
                say "ok: $archive:$found (sha256 $actual)"
                ;;
            *)
                problem "manifest entry is neither jniLibs nor assets: $path"
                ;;
        esac
    done < "$archive_manifest"
    done

    # arm64-only is a release invariant (abiFilters). A second ABI directory
    # means a partially compatible artifact.
    other_abis="$(printf '%s\n' "$entries" | grep -E '^(base/)?lib/[^/]+/.+\.so$' \
        | grep -Ev '^(base/)?lib/arm64-v8a/' | head -5 || true)"
    if [ -n "$other_abis" ]; then
        problem "$archive: contains native libraries for other ABIs: $(printf '%s' "$other_abis" | tr '\n' ' ')"
    fi
}

if [ -n "$ARCHIVES" ]; then
    # A here-document keeps the loop in the current shell, so problem counts
    # from check_archive are not lost in a subshell.
    while IFS= read -r archive; do
        [ -n "$archive" ] || continue
        check_archive "$archive"
    done <<EOF
$ARCHIVES
EOF
fi

if [ "$PROBLEMS" -ne 0 ]; then
    printf '\n%d problem(s). Kokoro assets are NOT ready; a build from this tree would crash at cold start or ship without the engine.\n' "$PROBLEMS" >&2
    exit 1
fi

say "PASS: all Kokoro assets verified."
exit 0
