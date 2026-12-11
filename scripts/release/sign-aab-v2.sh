#!/bin/bash
# ---------------------------------------------------------------------------
# Daymark 2.5.0 — sign a freshly built release AAB with the Daymark Google Play
#                upload key.
#
# Usage:
#   CANDIDATE=<40-char sha> EXPECTED_UNSIGNED=<sha256> \
#     ./sign-aab-v2.sh [unsigned.aab] [keystore.jks] [alias]
#
# Unlike sign-aab.sh (which is pinned to the 96cfc29 artefact and is kept
# unchanged as the record of that signing event), this copy takes the candidate
# commit and the expected unsigned digest from the environment. Both are
# required: the script refuses to run without them, so it cannot sign an
# unverified artefact.
#
# Defaults:
#   unsigned.aab  (required argument)
#   keystore      /Volumes/T5Backup/Daymark/03-local-assets/sensitive/
#                 daymark-google-play-upload-key-2026-10-31/daymark-upload-2026-10-31.jks
#   alias         daymark-upload
#
# Signs ONLY the artefact whose SHA-256 equals EXPECTED_UNSIGNED, built from
# CANDIDATE. Both are mandatory, so the script cannot sign an unverified file.
#
# Security properties (deliberate, do not "improve"):
#   * No password is ever passed on the command line, in an environment
#     variable, in a file, or into shell history. keytool and jarsigner prompt
#     on the terminal and echo nothing.
#   * Interactive use only: the script refuses to run without a terminal,
#     because a silently-piped password is exactly what must not happen.
#   * The keystore is opened read-only and is never written, moved or renamed.
#   * The unsigned AAB is opened read-only and is re-hashed after signing.
#   * apksigner is NOT used: an AAB is a JAR-format file, so jarsigner signs it.
#   * The signer certificate must match the Play Console upload-key fingerprint
#     BEFORE signing and AFTER signing, or the script refuses to proceed.
#
# Exit codes: 0 signed+verified, 1 pre-flight/certificate mismatch (nothing
#             signed), 2 signing failed, 3 post-sign verification failed.
# ---------------------------------------------------------------------------
set -uo pipefail
umask 077

CANDIDATE=${CANDIDATE:?set CANDIDATE to the 40-character candidate commit}
EXPECTED_UNSIGNED=${EXPECTED_UNSIGNED:?set EXPECTED_UNSIGNED to the SHA-256 of the unsigned AAB}
RUN_ID=${RUN_ID:-unknown}
# Confirmed by the owner from Play Console -> App integrity -> Upload key
# certificate, 2026-12-09. Supersedes 346BBEF3…AAFA7E (see signing/README.md).
EXPECTED_CERT_NORM=66BB22569FE44317BE4CF842D1237A3DC9C388F1A9CEF7BA19D507FE578E27ED
DEFAULT_KEYSTORE=/Volumes/T5Backup/Daymark/03-local-assets/sensitive/daymark-google-play-upload-key-2026-10-31/daymark-upload-2026-10-31.jks
DEFAULT_ALIAS=daymark-upload
PIN_MODEL=fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478
PIN_BM_FABLE=f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1

UNSIGNED=${1:?pass the path to the unsigned AAB}
KEYSTORE=${2:-$DEFAULT_KEYSTORE}
ALIAS=${3:-$DEFAULT_ALIAS}

OUT=${OUT:-$(dirname "$UNSIGNED")/daymark-2.5.0-vc5-upload-signed.aab}
LOG=${LOG:-$(dirname "$OUT")/signing-$(date -u +%Y%m%dT%H%M%SZ).log}
BT_CP_FILE=${BT_CP_FILE:-/tmp/bundletool.cp}

say() { printf '%s\n' "$*" | tee -a "$LOG"; }
hr()  { say "------------------------------------------------------------------------"; }
norm() { sed -n 's/.*SHA256:[[:space:]]*//p' | head -1 | tr -d ':' | tr 'a-f' 'A-F'; }

hr
say "Daymark 2.5.0 — release AAB signing"
say "candidate commit : $CANDIDATE"
say "started          : $(date -u +%Y-%m-%dT%H:%M:%SZ)"
say "unsigned AAB     : $UNSIGNED"
say "keystore         : $KEYSTORE   (read-only, never modified)"
say "alias            : $ALIAS"
say "signed output    : $OUT"
say "evidence log     : $LOG"
hr

# ---------------------------------------------------------------- pre-flight
say "[1/6] pre-flight"
[ -t 0 ] || { say "FAIL: no terminal attached. Run this from an interactive shell:"; say "      passwords must be typed by the owner, never piped."; exit 1; }
[ -f "$UNSIGNED" ] || { say "FAIL: unsigned AAB not found: $UNSIGNED"; exit 1; }
[ -f "$KEYSTORE" ] || { say "FAIL: keystore not found: $KEYSTORE"; exit 1; }
if ! head -c 1 "$KEYSTORE" >/dev/null 2>&1; then
  say "FAIL: keystore exists ($(stat -f%z "$KEYSTORE" 2>/dev/null) bytes) but this process may not read it."
  say "      macOS is denying file access (Operation not permitted) — grant Full Disk Access"
  say "      to the hosting application, or copy the keystore to a readable directory."
  say "      The original must not be modified, moved or renamed."
  exit 1
fi
[ -e "$OUT" ] && { say "FAIL: refusing to overwrite existing output: $OUT"; exit 1; }
say "  keystore file type: $(file -b "$KEYSTORE")"
say "  keystore size     : $(wc -c < "$KEYSTORE" | tr -d ' ') bytes"

before=$(shasum -a 256 "$UNSIGNED" | awk '{print $1}')
say "  unsigned SHA-256  : $before"
if [ "$before" != "$EXPECTED_UNSIGNED" ]; then
  say "FAIL: unsigned AAB SHA-256 does not match the approved artefact."
  say "      expected $EXPECTED_UNSIGNED"
  say "STOPPING — do not improvise a replacement."
  exit 1
fi
say "  unsigned SHA-256  : MATCH (run $RUN_ID, candidate $CANDIDATE)"

# ------------------------------------------------------- certificate (step 1)
hr
say "[2/6] certificate for alias '$ALIAS' — keytool will prompt for the store password."
say "      Type it at the prompt; nothing is echoed or recorded."
kt=$(keytool -list -v -keystore "$KEYSTORE" 2>&1)
printf '%s\n' "$kt" >> "$LOG"
# Same SIGPIPE class as step [4/6]; latent here while the keytool dump is small
# (< one pipe buffer), fixed for consistency so it cannot resurface.
if ! grep -q 'Alias name' <<< "$kt"; then
  say "FAIL: keytool could not read the keystore (wrong password?) — nothing signed."
  exit 1
fi
entry=$(printf '%s\n' "$kt" | awk -v want="$ALIAS" '
  /^Alias name:/ { cur=$0; sub(/^Alias name:[[:space:]]*/,"",cur); inblk=(cur==want) }
  inblk { print }')
if [ -z "$entry" ]; then
  say "FAIL: alias '$ALIAS' not present. Entries found:"
  printf '%s\n' "$kt" | grep '^Alias name' | sed 's/^/      /'
  exit 1
fi
printf '%s\n' "$entry" | grep -E 'Alias name|Entry type|Owner|Issuer|Valid from' | sed 's/^/  /' | tee -a "$LOG"
pre_norm=$(printf '%s\n' "$entry" | norm)
say "  alias cert SHA-256: $(printf '%s' "$pre_norm" | sed 's/../&:/g; s/:$//')"
if [ "$pre_norm" != "$EXPECTED_CERT_NORM" ]; then
  say "  FAIL: alias '$ALIAS' certificate does not match the Play Console upload key."
  say "        expected $(printf '%s' "$EXPECTED_CERT_NORM" | sed 's/../&:/g; s/:$//')"
  say "  STOPPING before signing — as instructed, a fingerprint mismatch is a hard stop."
  exit 1
fi
say "  RESULT: certificate MATCHES the Play Console upload key. Proceeding."

# ------------------------------------------------------------ sign (prompts)
hr
say "[3/6] signing — jarsigner will now prompt for the keystore and key passwords."
say "      They are not echoed and are not recorded."
hr
if ! jarsigner \
      -keystore "$KEYSTORE" \
      -signedjar "$OUT" \
      -sigalg SHA256withRSA \
      -digestalg SHA-256 \
      "$UNSIGNED" \
      "$ALIAS" 2>&1 | tee -a "$LOG"; then
  say "FAIL: jarsigner exited non-zero."
  exit 2
fi
[ -f "$OUT" ] || { say "FAIL: no signed output produced."; exit 2; }
say "  signed file       : $(wc -c < "$OUT" | tr -d ' ') bytes"

# ------------------------------------------------------------- verification
hr
say "[4/6] jarsigner -verify"
verify=$(jarsigner -verify -verbose -certs "$OUT" 2>&1)
printf '%s\n' "$verify" | tail -20 >> "$LOG"
# Here-string, not `printf ... | grep -q`: with `set -o pipefail` a `grep -q`
# that exits on its first match can kill the writer with SIGPIPE (141) and turn
# a successful verification into a false "NOT VERIFIED" — intermittently, so it
# cannot be reproduced on demand. The here-string keeps the same anchored match
# with no writer in the pipeline. See T5 evidence report 2026-12-11.
if grep -q '^jar verified\.' <<< "$verify"; then
  say "  RESULT: jar verified"
else
  say "  RESULT: NOT VERIFIED"
  printf '%s\n' "$verify" | tail -20
  exit 3
fi

say "[5/6] signing certificate of the signed AAB"
cert_out=$(keytool -printcert -jarfile "$OUT" 2>&1)
printf '%s\n' "$cert_out" >> "$LOG"
post_norm=$(printf '%s\n' "$cert_out" | norm)
say "  certificate SHA-256: $(printf '%s' "$post_norm" | sed 's/../&:/g; s/:$//')"
if [ "$post_norm" != "$EXPECTED_CERT_NORM" ]; then
  say "  RESULT: MISMATCH — expected $EXPECTED_CERT_NORM, got $post_norm"
  say "  STOPPING. This is not the upload key; do not distribute this artefact."
  exit 3
fi
say "  RESULT: MATCHES the Play Console upload key"

say "[6/6] bundle structure, identity, assets"
if [ -f "$BT_CP_FILE" ]; then
  bt() { java -cp "$(cat "$BT_CP_FILE")" com.android.tools.build.bundletool.BundleToolMain "$@"; }
  say "  bundletool        : $(bt version 2>&1)"
  if bt validate --bundle="$OUT" >>"$LOG" 2>&1; then say "  validate          : PASS"; else say "  validate          : FAIL"; exit 3; fi
  bt dump manifest --bundle="$OUT" --module=base 2>/dev/null \
    | grep -E 'package=|versionCode=|versionName=' | sed 's/^/  /' | tee -a "$LOG"
else
  say "  WARNING: bundletool classpath file $BT_CP_FILE missing — validate manually."
fi

tmpd=$(mktemp -d) || exit 3
for pair in "model_quantized.onnx:$PIN_MODEL" "bm_fable.bin:$PIN_BM_FABLE"; do
  f=${pair%%:*}; want=${pair##*:}
  unzip -p "$OUT" "base/assets/kokoro/$f" > "$tmpd/$f" 2>/dev/null
  got=$(shasum -a 256 "$tmpd/$f" | awk '{print $1}')
  if [ "$got" = "$want" ]; then say "  kokoro/$f: MATCH"; else say "  kokoro/$f: MISMATCH ($got)"; rm -rf "$tmpd"; exit 3; fi
done
rm -rf "$tmpd"
say "  ff_siwis.bin      : $(unzip -l "$OUT" 2>/dev/null | grep -c ff_siwis) (expect 0)"
say "  em_alex.bin       : $(unzip -l "$OUT" 2>/dev/null | grep -c em_alex) (expect 0)"
say "  parakeet assets   : $(unzip -l "$OUT" 2>/dev/null | grep -c 'parakeet/assets/parakeet/') files"

after=$(shasum -a 256 "$UNSIGNED" | awk '{print $1}')
signed=$(shasum -a 256 "$OUT" | awk '{print $1}')
say "  unsigned AAB (unchanged): $after"
[ "$after" = "$EXPECTED_UNSIGNED" ] || { say "  FAIL: the unsigned AAB changed during signing!"; exit 3; }
hr
say "RESULT: SIGNED AND VERIFIED — $(date -u +%Y-%m-%dT%H:%M:%SZ)"
say "  unsigned AAB SHA-256 : $EXPECTED_UNSIGNED"
say "  SIGNED AAB SHA-256   : $signed"
say "  signed AAB path      : $OUT"
say "  signed AAB size      : $(wc -c < "$OUT" | tr -d ' ') bytes"
say "  certificate SHA-256  : $(printf '%s' "$EXPECTED_CERT_NORM" | sed 's/../&:/g; s/:$//')"
say "  keystore             : $(basename "$KEYSTORE")"
say "  alias                : $ALIAS"
say "  candidate commit     : $CANDIDATE"
hr
exit 0
