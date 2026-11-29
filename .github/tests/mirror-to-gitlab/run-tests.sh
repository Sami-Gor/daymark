#!/usr/bin/env bash
#
# Local regression tests for .github/workflows/mirror-to-gitlab.yml.
#
# Two kinds of test, both reading the real workflow file:
#
# * Static configuration tests (test_cfg_*) parse the YAML with
#   check-workflow-config.py and assert the trigger and concurrency settings
#   (delete trigger, queue: max, cancel-in-progress: false, group name, ...).
#   test_cfg_negative_controls proves each check fails on mutated copies.
# * Behaviour tests execute the workflow's real `run:` blocks (via
#   run-workflow.py, which also honours the real `on:` triggers, env and
#   `if:` settings) against two local bare repositories standing in for GitHub
#   and GitLab. A git wrapper (mock-bin/git) records every git call and
#   injects transport failures on request. All GitHub/GitLab URLs are rewritten
#   to the local repositories and every non-file transport is disabled, so no
#   test can reach the network or touch a live repository.
#
# The mock GitLab is seeded with all 16 GitLab-only refs listed in
# historical-gitlab-only-refs.tsv (from the 2026-11-29 audit), and every job
# is followed by a check that all 16 are unchanged. By default they point at
# fake stand-in objects (the mapping is printed). Set
# MIRROR_TEST_HISTORICAL_OBJECTS to a local git directory that contains the
# real audited objects to seed the exact audited object IDs instead.
#
# Usage:
#   .github/tests/mirror-to-gitlab/run-tests.sh
#
# Optional environment:
#   MIRROR_WORKFLOW     workflow file to test (default: the repo's workflow)
#   MIRROR_TEST_SUITE   all (default) | regression  (regression = behaviour
#                       that predates delete-event support)
#   MIRROR_TEST_FILTER  only run tests whose name contains this string
#   MIRROR_TEST_KEEP=1  keep the temporary work directory
#   MIRROR_TEST_HISTORICAL_OBJECTS  local git dir holding the real audited
#                       objects (read-only; used through a git alternate)
#   MIRROR_TEST_MAPPING_OUT  write the historical-ref seeding map to this file
#
# Requires bash 4+, git, python3 with PyYAML. Exits non-zero if any case fails.
# Test functions are discovered with `declare -F` and called indirectly.
# shellcheck disable=SC2317
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
WORKFLOW="${MIRROR_WORKFLOW:-$ROOT/.github/workflows/mirror-to-gitlab.yml}"
SUITE="${MIRROR_TEST_SUITE:-all}"
FILTER="${MIRROR_TEST_FILTER:-}"
REAL_GIT="$(command -v git)"
REPO="Sami-Gor/daymark"
# Fake credentials. They must never appear in step output or summaries.
GL_TOKEN="fake-gitlab-mirror-token-7f3a9c41"
GH_TOKEN_VALUE="fake-github-job-token-0d1e2f3a"
ZERO=0000000000000000000000000000000000000000

HIST_FILE="$HERE/historical-gitlab-only-refs.tsv"
HIST_OBJECTS="${MIRROR_TEST_HISTORICAL_OBJECTS:-}"
[ -f "$WORKFLOW" ] || { echo "error: workflow not found: $WORKFLOW" >&2; exit 2; }
[ -f "$HIST_FILE" ] || { echo "error: missing $HIST_FILE" >&2; exit 2; }
HIST_COUNT=$(grep -vc '^#' "$HIST_FILE")
[ "$HIST_COUNT" = "16" ] || { echo "error: expected 16 historical refs, found $HIST_COUNT" >&2; exit 2; }
if [ -n "$HIST_OBJECTS" ]; then
  HIST_OBJECTS="$(cd "$HIST_OBJECTS" && pwd -P)" || exit 2
  HIST_MODE=real
  while IFS=$'\t' read -r _ref _kind _oid _peeled; do
    for _o in "$_oid" "$_peeled"; do
      [ "$_o" = "-" ] && continue
      "$(command -v git)" --git-dir="$HIST_OBJECTS" cat-file -e "$_o" 2>/dev/null || {
        echo "error: $_o ($_ref) not found in MIRROR_TEST_HISTORICAL_OBJECTS; refusing to fall back silently" >&2; exit 2; }
    done
  done < <(grep -v '^#' "$HIST_FILE")
else
  HIST_MODE=fake
fi
python3 -c 'import yaml' 2>/dev/null || { echo "error: python3 with PyYAML is required" >&2; exit 2; }

WORKROOT="$(mktemp -d "${TMPDIR:-/tmp}/mirror-tests.XXXXXX")"
cleanup() { if [ "${MIRROR_TEST_KEEP:-0}" != "1" ]; then rm -rf "$WORKROOT"; else echo "kept: $WORKROOT"; fi; }
trap cleanup EXIT

export GIT_AUTHOR_NAME="Mirror Test" GIT_AUTHOR_EMAIL="mirror-test@example.invalid"
export GIT_COMMITTER_NAME="Mirror Test" GIT_COMMITTER_EMAIL="mirror-test@example.invalid"
export GIT_AUTHOR_DATE="2026-11-29T12:00:00Z" GIT_COMMITTER_DATE="2026-11-29T12:00:00Z"

hist_checks=0
pass_count=0
fail_count=0
failed_tests=()
current_failed=0
T=""
OUT=""
run_seq=0

note_fail() { echo "    FAIL: $*"; current_failed=1; }

g() { "$REAL_GIT" "$@"; }
gh_git() { "$REAL_GIT" --git-dir="$T/github.git" "$@"; }
gl_git() { "$REAL_GIT" --git-dir="$T/gitlab.git" "$@"; }

new_commit() {
  # new_commit <git-dir> <parent-ref-or-empty> <message>
  local dir="$1" parent="$2" msg="$3" tree
  tree=$(printf '%s\n' "$msg" | "$REAL_GIT" --git-dir="$dir" hash-object -w --stdin)
  tree=$(printf '100644 blob %s\tfile.txt\n' "$tree" | "$REAL_GIT" --git-dir="$dir" mktree)
  if [ -n "$parent" ]; then
    printf '%s\n' "$msg" | "$REAL_GIT" --git-dir="$dir" commit-tree "$tree" -p "$parent"
  else
    printf '%s\n' "$msg" | "$REAL_GIT" --git-dir="$dir" commit-tree "$tree"
  fi
}

setup_fixture() {
  T="$WORKROOT/$1"
  mkdir -p "$T/mock" "$T/home" "$T/workspace"
  g init -q --bare "$T/github.git"
  g -C "$T/github.git" symbolic-ref HEAD refs/heads/main
  local c1 c2 fa fb rx dep
  c1=$(new_commit "$T/github.git" "" "c1")
  c2=$(new_commit "$T/github.git" "$c1" "c2")
  fa=$(new_commit "$T/github.git" "$c2" "feature a")
  fb=$(new_commit "$T/github.git" "$c2" "feature b")
  rx=$(new_commit "$T/github.git" "$c1" "release x")
  dep=$(new_commit "$T/github.git" "$c2" "dependabot bump")
  gh_git update-ref refs/heads/main "$c2"
  gh_git update-ref refs/heads/feature/a "$fa"
  gh_git update-ref refs/heads/feature/b "$fb"
  gh_git update-ref refs/heads/release/x "$rx"
  gh_git update-ref refs/heads/dependabot/npm_and_yarn/foo-1.2.3 "$dep"
  gh_git update-ref refs/tags/v0.9 "$c1"
  gh_git tag -a -m "v1.0" v1.0 "$c2"

  # GitLab starts as an exact mirror of the intended refs ...
  g init -q --bare "$T/gitlab.git"
  g -C "$T/gitlab.git" symbolic-ref HEAD refs/heads/main
  gh_git push -q "$T/gitlab.git" refs/heads/main refs/heads/feature/a refs/heads/feature/b refs/heads/release/x refs/tags/v0.9 refs/tags/v1.0
  seed_historical_refs
  # Emulate GitLab's protected `main` (no delete, no force-push) and an
  # optional "reject all deletions" switch.
  cat > "$T/gitlab.git/hooks/update" <<HOOK
#!/bin/sh
ref="\$1"; old="\$2"; new="\$3"
if [ "\$ref" = refs/heads/main ]; then
  if [ "\$new" = "$ZERO" ]; then echo "GitLab: You can only delete protected branches using the web interface."; exit 1; fi
  if [ "\$old" != "$ZERO" ] && ! git merge-base --is-ancestor "\$old" "\$new"; then echo "GitLab: You are not allowed to force push code to a protected branch."; exit 1; fi
fi
if [ "\$new" = "$ZERO" ] && [ -e "$T/mock/reject-deletes" ]; then echo "GitLab: deletion rejected (mock)"; exit 1; fi
exit 0
HOOK
  chmod +x "$T/gitlab.git/hooks/update"

  cat > "$T/gitconfig" <<CFG
[url "file://$T/gitlab.git"]
	insteadOf = https://oauth2:${GL_TOKEN}@gitlab.com/${REPO}.git
[url "file://$T/github.git"]
	insteadOf = https://x-access-token:${GH_TOKEN_VALUE}@github.com/${REPO}.git
[protocol]
	allow = never
[protocol "file"]
	allow = always
[advice]
	detachedHead = false
[init]
	defaultBranch = main
CFG
}

# seed_historical_refs: put all 16 audited GitLab-only refs into the mock
# GitLab. real mode: the exact audited object IDs, with the objects borrowed
# read-only from MIRROR_TEST_HISTORICAL_OBJECTS through a git alternate.
# fake mode: deterministic stand-in objects of the same kind (commit for a
# branch or lightweight tag, tag object -> commit for the annotated tag).
seed_historical_refs() {
  local ref kind oid peeled use_oid use_peeled c
  : > "$T/historical-map.tsv"
  if [ "$HIST_MODE" = "real" ]; then
    printf '%s/objects\n' "$HIST_OBJECTS" >> "$T/gitlab.git/objects/info/alternates"
  fi
  while IFS=$'\t' read -r ref kind oid peeled; do
    if [ "$HIST_MODE" = "real" ]; then
      use_oid="$oid"; use_peeled="$peeled"
    else
      c=$(new_commit "$T/gitlab.git" "" "fake stand-in for ${ref} (audited ${oid})")
      case "$kind" in
        tag-annotated)
          use_peeled="$c"
          use_oid=$(printf 'object %s\ntype commit\ntag %s\ntagger Mirror Test <mirror-test@example.invalid> 1795953600 +0000\n\nfake stand-in for audited tag object %s (peeled %s)\n' \
            "$c" "${ref#refs/tags/}" "$oid" "$peeled" | gl_git mktag)
          ;;
        *) use_oid="$c"; use_peeled="-" ;;
      esac
    fi
    gl_git update-ref "$ref" "$use_oid"
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$ref" "$kind" "$oid" "$peeled" "$use_oid" "$use_peeled" >> "$T/historical-map.tsv"
  done < <(grep -v '^#' "$HIST_FILE")
  historical_state > "$T/historical-expected.txt"
  # The seeded state must match the map exactly (kind, object ID, peeled).
  local want
  want=$(awk -F'\t' '{k=($2=="tag-annotated")?"tag":"commit"; p=($6=="-")?"":" "$6; print $1 " " $5 " " k p}' "$T/historical-map.tsv" | sort)
  if [ "$want" != "$(cat "$T/historical-expected.txt")" ]; then
    echo "error: historical seeding mismatch" >&2; diff <(printf '%s\n' "$want") "$T/historical-expected.txt" >&2; exit 2
  fi
  if [ ! -e "$WORKROOT/historical-map.tsv" ]; then cp "$T/historical-map.tsv" "$WORKROOT/historical-map.tsv"; fi
}

# historical_state: ref, object ID, object type and peeled commit for the 16
# refs, plus a SHA-256 of each object's raw bytes.
historical_state() {
  local ref
  while IFS=$'\t' read -r ref _; do
    "$REAL_GIT" --git-dir="$T/gitlab.git" for-each-ref --format='%(refname) %(objectname) %(objecttype) %(*objectname)' "$ref" | awk -v r="$ref" '$1 == r'
  done < <(grep -v '^#' "$HIST_FILE") | sed 's/ *$//' | sort
}
historical_bytes() {
  local ref oid type
  while IFS=$'\t' read -r ref _; do
    oid=$("$REAL_GIT" --git-dir="$T/gitlab.git" rev-parse --verify -q "$ref") || { echo "$ref MISSING"; continue; }
    type=$("$REAL_GIT" --git-dir="$T/gitlab.git" cat-file -t "$oid")
    printf '%s %s\n' "$ref" "$("$REAL_GIT" --git-dir="$T/gitlab.git" cat-file "$type" "$oid" | sha256sum | cut -d' ' -f1)"
  done < <(grep -v '^#' "$HIST_FILE") | sort
}
check_historical_intact() {
  hist_checks=$((hist_checks + 1))
  local now
  now=$(historical_state)
  if [ "$now" != "$(cat "$T/historical-expected.txt")" ]; then
    note_fail "historical GitLab-only refs changed:
$(diff "$T/historical-expected.txt" <(printf '%s\n' "$now"))"
    return
  fi
  if [ ! -e "$T/historical-bytes.txt" ]; then historical_bytes > "$T/historical-bytes.txt"; fi
  [ "$(historical_bytes)" = "$(cat "$T/historical-bytes.txt")" ] || note_fail "historical ref object bytes changed"
  [ "$(grep -c . "$T/historical-expected.txt")" = "16" ] || note_fail "expected 16 historical refs in the mock GitLab"
}

snapshot() { "$REAL_GIT" --git-dir="$1" for-each-ref --format='%(refname) %(objectname)' | sort; }

# run_job <event_name> <GITHUB_REF> <event-json> [allow-undeclared]
run_job() {
  run_seq=$((run_seq + 1))
  OUT="$T/out-$run_seq"
  rm -rf "$T/workspace"; mkdir -p "$OUT" "$T/workspace"
  : > "$OUT/summary.md"
  snapshot "$T/gitlab.git" > "$OUT/gitlab-before.txt"
  snapshot "$T/github.git" > "$OUT/github-before.txt"
  : > "$T/mock/git-calls.log"
  rm -f "$T/mock/state-pushed"
  python3 - "$OUT/scenario.json" "$1" "$2" "$3" "${4:-}" <<PY
import json, sys
out, event_name, github_ref, event_json, allow = sys.argv[1:6]
event = json.loads(event_json)
event.setdefault("repository", {"name": "daymark", "default_branch": "main"})
json.dump({
  "event_name": event_name, "github_ref": github_ref, "repository": "$REPO",
  "workspace": "$T/workspace", "gitlab_token": "$GL_TOKEN", "github_token": "$GH_TOKEN_VALUE",
  "event": event, "allow_undeclared_event": allow == "allow-undeclared",
  "base_env": {"PATH": "$HERE/mock-bin:" + "$PATH", "HOME": "$T/home", "LANG": "C.UTF-8",
               "GIT_CONFIG_GLOBAL": "$T/gitconfig", "GIT_CONFIG_NOSYSTEM": "1",
               "GIT_TERMINAL_PROMPT": "0", "MOCK_DIR": "$T/mock", "MOCK_REAL_GIT": "$REAL_GIT",
               "RUNNER_TEMP": "$T/workspace", "TMPDIR": "$T/workspace"},
}, open(out, "w"))
PY
  python3 "$HERE/run-workflow.py" "$WORKFLOW" "$OUT/scenario.json" "$OUT" > "$OUT/runner.log" 2>&1 || {
    note_fail "runner error: $(cat "$OUT/runner.log")"; return; }
  cp "$T/mock/git-calls.log" "$OUT/git-calls.log"
  snapshot "$T/gitlab.git" > "$OUT/gitlab-after.txt"
  check_no_secrets
  check_historical_intact
}

step_status() { python3 -c 'import json,sys;r=json.load(open(sys.argv[1]));i=int(sys.argv[2]);print(r["steps"][i]["status"] if i < len(r["steps"]) else r["conclusion"])' "$OUT/result.json" "$1"; }
conclusion() { python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["conclusion"])' "$OUT/result.json"; }
all_output() { cat "$OUT"/step-*.log "$OUT/summary.md" 2>/dev/null; }

expect_steps() {
  # expect_steps <clone> <mirror> <verify>
  local i want got
  i=0
  for want in "$@"; do
    got=$(step_status "$i")
    [ "$got" = "$want" ] || note_fail "step $i expected $want, got $got"
    i=$((i + 1))
  done
}
gitlab_calls() { grep -F 'gitlab.com' "$OUT/git-calls.log" || true; }
gitlab_pushes() { grep -F '[push]' "$OUT/git-calls.log" | grep -F 'gitlab.com' || true; }
expect_no_gitlab_contact() {
  [ -z "$(gitlab_calls)" ] || note_fail "expected no GitLab contact, saw: $(gitlab_calls | sed -E 's#oauth2:[^@]*@#oauth2:***@#g')"
}
expect_no_gitlab_push() {
  [ -z "$(gitlab_pushes)" ] || note_fail "expected no GitLab push, saw: $(gitlab_pushes | sed -E 's#oauth2:[^@]*@#oauth2:***@#g')"
}
expect_dest_unchanged() {
  diff -u "$OUT/gitlab-before.txt" "$OUT/gitlab-after.txt" > "$OUT/gitlab.diff" || note_fail "GitLab refs changed: $(cat "$OUT/gitlab.diff")"
}
# expect_dest_diff <expected 'diff' lines as produced by comm>
expect_dest_change() {
  local expected="$1" actual
  actual=$( { comm -23 "$OUT/gitlab-before.txt" "$OUT/gitlab-after.txt" | sed 's/^/- /'; comm -13 "$OUT/gitlab-before.txt" "$OUT/gitlab-after.txt" | sed 's/^/+ /'; } )
  [ "$actual" = "$expected" ] || note_fail "GitLab ref change mismatch. expected:
$expected
actual:
$actual"
}
expect_output() { grep -Fq -- "$1" <<<"$(all_output)" || note_fail "expected output to contain: $1"; }
expect_no_output() { ! grep -Fq -- "$1" <<<"$(all_output)" || note_fail "expected output NOT to contain: $1"; }
expect_summary() { grep -Fq -- "$1" "$OUT/summary.md" || note_fail "expected summary to contain: $1"; }
expect_no_summary() { ! grep -Fq -- "$1" "$OUT/summary.md" || note_fail "expected summary NOT to contain: $1"; }
check_no_secrets() {
  local hits
  hits=$(all_output | grep -cF -e "$GL_TOKEN" -e "$GH_TOKEN_VALUE" || true)
  [ "$hits" = "0" ] || note_fail "credential value exposed in step output or summary ($hits line(s))"
}
gl_sha() { gl_git rev-parse --verify -q "$1" || true; }
gh_sha() { gh_git rev-parse --verify -q "$1" || true; }

delete_event() { printf '{"ref": %s, "ref_type": %s}' "$(python3 -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$1")" "$(python3 -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$2")"; }

run_test() {
  local suite="$1" name="$2"
  if [ "$SUITE" = "regression" ] && [ "$suite" != "regression" ]; then return; fi
  if [ -n "$FILTER" ] && [[ "$name" != *"$FILTER"* ]]; then return; fi
  current_failed=0
  setup_fixture "$name"
  echo "--- $name"
  "$name"
  if (( current_failed )); then
    fail_count=$((fail_count + 1)); failed_tests+=("$name"); echo "    => FAIL"
  else
    pass_count=$((pass_count + 1)); echo "    => PASS"
  fi
}

########################################################################
# Delete-event tests (spec section 13)
########################################################################

test_delete_ordinary_branch() {
  local old; old=$(gl_sha refs/heads/feature/a)
  gh_git update-ref -d refs/heads/feature/a
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  expect_dest_change "- refs/heads/feature/a $old"
  local pushes; pushes=$(gitlab_pushes)
  [ "$(printf '%s\n' "$pushes" | grep -c .)" = "1" ] || note_fail "expected exactly one GitLab push, got: $pushes"
  grep -Fq ' [:refs/heads/feature/a]' <<<"$pushes" || note_fail "push did not use the exact refspec :refs/heads/feature/a"
  [ "$(printf '%s\n' "$pushes" | grep -o ' \[[^]]*\]' | tail -n +2 | grep -vF '[--porcelain]' | grep -vF 'gitlab.com' | tr -d ' ')" = "[:refs/heads/feature/a]" ] || note_fail "unexpected extra refspecs in push: $pushes"
  grep -Eq '\[--mirror\]|\[--prune\]|\*' <<<"$pushes" && note_fail "push used --mirror, --prune or a wildcard"
  expect_summary "deleted on GitLab and verified absent"
}

test_delete_tag_event() {
  gh_git update-ref -d refs/tags/v0.9
  run_job delete refs/heads/main "$(delete_event v0.9 tag)"
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_contact
  expect_summary "Tag deletion event received; tag deletion is intentionally not mirrored."
}

test_delete_dependabot_branch() {
  gh_git update-ref -d refs/heads/dependabot/npm_and_yarn/foo-1.2.3
  run_job delete refs/heads/main "$(delete_event dependabot/npm_and_yarn/foo-1.2.3 branch)"
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_contact
  expect_summary "Dependabot branch"
}

test_delete_legacy_dependabot_branch_with_gitlab_copy() {
  # A Dependabot branch that does have a GitLab copy must still be left alone.
  run_job delete refs/heads/main "$(delete_event dependabot/npm_and_yarn/zod-4.6.6 branch)"
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_contact
}

test_delete_default_branch_refused() {
  run_job delete refs/heads/main "$(delete_event main branch)"
  expect_steps success failure success
  expect_dest_unchanged
  expect_no_gitlab_contact
  expect_output "refusing to delete the default branch"
}

test_delete_default_branch_unknown_fails_closed() {
  gh_git update-ref -d refs/heads/feature/a
  run_job delete refs/heads/main '{"ref": "feature/a", "ref_type": "branch", "repository": {"name": "daymark", "default_branch": ""}}'
  expect_steps success failure success
  expect_dest_unchanged
  expect_no_gitlab_push
}

test_delete_missing_branch_name() {
  run_job delete refs/heads/main "$(delete_event '' branch)"
  expect_steps success failure success
  expect_dest_unchanged
  expect_no_gitlab_contact
}

test_delete_missing_ref_type() {
  run_job delete refs/heads/main "$(delete_event feature/a '')"
  expect_steps success failure success
  expect_dest_unchanged
  expect_no_gitlab_contact
}

test_delete_unknown_ref_type() {
  run_job delete refs/heads/main "$(delete_event feature/a repository)"
  expect_steps success failure success
  expect_dest_unchanged
  expect_no_gitlab_contact
}

test_delete_invalid_ref_formats() {
  local bad
  local -a cases=('feature/..x' 'bad~1' 'bad^2' 'with space' 'wild*' 'q?' 'br[ack' 'ends.lock' 'trailing/' 'trailing.' 'a//b' 'x@{1}' $'nl\n::error::INJECTED' $'tab\tx' 'back\slash' ':refs/heads/main' '-n' '.hidden')
  for bad in "${cases[@]}"; do
    run_job delete refs/heads/main "$(delete_event "$bad" branch)"
    [ "$(step_status 1)" = "failure" ] || note_fail "invalid ref $(printf '%q' "$bad") was not rejected"
    expect_dest_unchanged
    expect_no_gitlab_contact
    if grep -q '^::error::INJECTED' <<<"$(all_output)"; then note_fail "untrusted ref echoed as a workflow command"; fi
  done
  # The same guard applies to a tag name: malformed input fails closed.
  run_job delete refs/heads/main "$(delete_event $'x\n::warning::INJECTED' tag)"
  [ "$(step_status 1)" = "failure" ] || note_fail "malformed tag ref was not rejected"
  expect_no_gitlab_contact
  if grep -q '^::warning::INJECTED' <<<"$(all_output)"; then note_fail "untrusted tag ref echoed as a workflow command"; fi
}

test_delete_source_check_fails() {
  gh_git update-ref -d refs/heads/feature/a
  # The job-start clone succeeds; the live GitHub check before deletion fails.
  touch "$T/mock/fail-ls-remote-github"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success failure success
  expect_dest_unchanged
  expect_no_gitlab_push
  expect_output "GitHub source check failed"
}

test_delete_already_absent_on_gitlab() {
  gh_git update-ref -d refs/heads/feature/a
  gl_git update-ref -d refs/heads/feature/a
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_push
  expect_summary "already absent on GitLab"
}

test_delete_gitlab_rejects_deletion() {
  gh_git update-ref -d refs/heads/feature/a
  touch "$T/mock/reject-deletes"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success failure success
  expect_dest_unchanged
  expect_output "deletion rejected (mock)"
}

test_delete_post_delete_ref_still_exists() {
  gh_git update-ref -d refs/heads/feature/a
  touch "$T/mock/push-fake-success"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success failure success
  expect_dest_unchanged
  expect_output "still present on GitLab after deletion"
}

test_delete_push_error_but_ref_absent() {
  # The deletion push exits non-zero even though GitLab applied it: the run
  # must still fail, because a failed destination deletion push is a failure.
  gh_git update-ref -d refs/heads/feature/a
  touch "$T/mock/push-error-after-apply"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success failure success
  [ -z "$(gl_sha refs/heads/feature/a)" ] || note_fail "fixture: push should have been applied"
  expect_output "GitLab deletion push failed"
}

test_delete_post_delete_query_fails() {
  gh_git update-ref -d refs/heads/feature/a
  touch "$T/mock/fail-ls-remote-gitlab-after-push"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  [ "$(step_status 1)" = "failure" ] || note_fail "mirror step should fail when post-delete verification query fails"
  expect_output "post-delete verification query failed"
}

test_delete_pre_delete_gitlab_query_fails() {
  gh_git update-ref -d refs/heads/feature/a
  touch "$T/mock/fail-ls-remote-gitlab"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success failure success
  expect_dest_unchanged
  expect_no_gitlab_push
}

test_delete_branch_recreated_on_github() {
  # Deleted and recreated (new tip) before the delayed delete event runs.
  local new; new=$(new_commit "$T/github.git" refs/heads/main "feature a recreated")
  gh_git update-ref refs/heads/feature/a "$new"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  [ "$(gl_sha refs/heads/feature/a)" = "$new" ] || note_fail "GitLab feature/a should be the current GitHub tip $new, got $(gl_sha refs/heads/feature/a)"
  local old; old=$(grep ' refs/heads/feature/a$\|^refs/heads/feature/a ' "$OUT/gitlab-before.txt" | awk '{print $2}')
  expect_dest_change "- refs/heads/feature/a $old
+ refs/heads/feature/a $new"
  grep -Fq '[:refs/heads/feature/a]' <<<"$(gitlab_pushes)" && note_fail "a delete refspec was issued for a recreated branch"
  expect_summary "stale deletion event superseded"
}

test_delete_branch_recreated_same_tip() {
  # Recreated at the same commit GitLab already has: no deletion, no change.
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  expect_dest_unchanged
  grep -Fq '[:refs/heads/feature/a]' <<<"$(gitlab_pushes)" && note_fail "a delete refspec was issued for an existing branch"
  expect_summary "stale deletion event superseded"
}

test_delete_duplicate_event() {
  local old; old=$(gl_sha refs/heads/feature/a)
  gh_git update-ref -d refs/heads/feature/a
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  expect_dest_change "- refs/heads/feature/a $old"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_push
  expect_summary "already absent on GitLab"
}

test_delete_routing_never_full_sync() {
  gh_git update-ref -d refs/heads/feature/a
  # Make a full sync detectable: GitHub has a branch GitLab lacks.
  gh_git update-ref refs/heads/feature/new "$(gh_sha refs/heads/main)"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  [ -z "$(gl_sha refs/heads/feature/new)" ] || note_fail "delete event published feature/new: it entered the full-sync path"
  expect_no_summary "Final verification"
  expect_no_summary "full sync"
  expect_no_summary "Destination-only refs"
}

test_delete_default_branch_verification_skipped() {
  gh_git update-ref -d refs/heads/feature/a
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_steps success success success
  expect_summary "Default-branch verification: not applicable to delete events"
  expect_no_summary "### Default-branch verification"
  # Only the mirror step may contact GitLab (3 calls: pre-check, push, post-check).
  [ "$(gitlab_calls | grep -c .)" = "3" ] || note_fail "expected exactly 3 GitLab git calls, got $(gitlab_calls | grep -c .)"
}

test_delete_redaction_on_error_paths() {
  # Failures whose raw git output contains the credential-bearing URLs.
  gh_git update-ref -d refs/heads/feature/a
  touch "$T/mock/fail-ls-remote-github"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_output "x-access-token:***@github.com"
  rm -f "$T/mock/fail-ls-remote-github"; touch "$T/mock/fail-ls-remote-gitlab"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_output "oauth2:***@gitlab.com"
  rm -f "$T/mock/fail-ls-remote-gitlab"; touch "$T/mock/fail-ls-remote-gitlab-after-push"
  run_job delete refs/heads/main "$(delete_event feature/a branch)"
  expect_output "oauth2:***@gitlab.com"
  # check_no_secrets runs after every job.
}

test_push_deleted_recreated_fallback_safe() {
  # The push-event fallback shares the delete guards: stale push deletion
  # must not delete a branch that exists on GitHub again.
  run_job push refs/heads/feature/a '{"ref": "refs/heads/feature/a", "deleted": true}'
  expect_steps success success success
  expect_dest_unchanged
  grep -Fq '[:refs/heads/feature/a]' <<<"$(gitlab_pushes)" && note_fail "push fallback deleted a branch that exists on GitHub"
}

test_push_deleted_invalid_ref_fallback() {
  run_job push 'refs/heads/bad..ref' '{"ref": "refs/heads/bad..ref", "deleted": true}'
  expect_steps success failure success
  expect_no_gitlab_push
}

test_unexpected_event_fails_closed() {
  # GitHub would not start this workflow for pull_request (the runner reports
  # not_triggered); forcing the event exercises the script's own guard.
  run_job pull_request refs/pull/1/merge '{}'
  [ "$(conclusion)" = "not_triggered" ] || note_fail "undeclared event should not trigger a run, got $(conclusion)"
  run_job pull_request refs/pull/1/merge '{}' allow-undeclared
  [ "$(step_status 1)" = "failure" ] || note_fail "unexpected event did not fail closed"
  expect_no_gitlab_push
}

test_historical_refs_seeded_exactly() {
  # The fixture contains all 16 audited refs with the expected names/kinds,
  # and in real mode the exact audited object IDs.
  local ref kind oid peeled use_oid use_peeled n=0
  while IFS=$'\t' read -r ref kind oid peeled use_oid use_peeled; do
    n=$((n + 1))
    [ "$(gl_sha "$ref")" = "$use_oid" ] || note_fail "$ref not seeded at $use_oid"
    if [ "$HIST_MODE" = "real" ]; then
      [ "$use_oid" = "$oid" ] || note_fail "$ref: real mode must use audited $oid"
      [ "$use_peeled" = "$peeled" ] || note_fail "$ref: real mode peeled must be $peeled"
    fi
    case "$kind" in
      tag-annotated) [ "$(gl_git cat-file -t "$use_oid")" = "tag" ] || note_fail "$ref should be an annotated tag object"
                     [ "$(gl_sha "$ref^{commit}")" = "$use_peeled" ] || note_fail "$ref peeled commit mismatch" ;;
      *) [ "$(gl_git cat-file -t "$use_oid")" = "commit" ] || note_fail "$ref should point at a commit" ;;
    esac
    [ -z "$(gh_sha "$ref")" ] || note_fail "$ref must not exist on the mock GitHub"
  done < "$T/historical-map.tsv"
  [ "$n" = "16" ] || note_fail "expected 16 seeded refs, got $n"
  [ "$(grep -c '^refs/heads/dependabot/' "$T/historical-map.tsv")" = "11" ] || note_fail "expected 11 Dependabot refs"
  [ "$(grep -c '^refs/heads/' "$T/historical-map.tsv")" = "14" ] || note_fail "expected 14 branches"
  [ "$(grep -c '^refs/tags/' "$T/historical-map.tsv")" = "2" ] || note_fail "expected 2 tags"
}

test_historical_refs_survive_every_event_type() {
  # One fixture, a sequence of every relevant run type; the 16 refs are
  # checked after each job (check_historical_intact runs inside run_job).
  local new
  gh_git update-ref -d refs/heads/feature/a
  run_job delete refs/heads/main "$(delete_event feature/a branch)"                      # delete
  run_job delete refs/heads/main "$(delete_event feature/a branch)"                      # duplicate delete
  new=$(new_commit "$T/github.git" refs/heads/main "b recreated")
  gh_git update-ref refs/heads/feature/b "$new"
  run_job delete refs/heads/main "$(delete_event feature/b branch)"                      # recreated branch (stale delete)
  new=$(new_commit "$T/github.git" refs/heads/release/x "push")
  gh_git update-ref refs/heads/release/x "$new"
  run_job push refs/heads/release/x '{"ref": "refs/heads/release/x", "deleted": false}'  # push
  run_job delete refs/heads/main "$(delete_event v0.9 tag)"                              # tag delete
  run_job delete refs/heads/main "$(delete_event dependabot/npm_and_yarn/zod-4.5.4 branch)"  # dependabot delete
  run_job schedule refs/heads/main '{}'                                                   # full sync
  run_job workflow_dispatch refs/heads/main '{}'                                          # manual full sync
  [ "$(conclusion)" = "success" ] || note_fail "final full sync should succeed"
}

test_full_sync_reports_destination_only_refs() {
  run_job schedule refs/heads/main '{}'
  expect_steps success success success
  expect_dest_unchanged
  expect_summary "### Destination-only refs (informational; nothing deleted)"
  expect_summary "GitLab-only ordinary branches: 3"
  expect_summary "GitLab-only Dependabot branches (legacy, excluded from publication): 11"
  expect_summary "GitLab-only tags (retained under tag policy): 2"
  local r
  while IFS=$'\t' read -r r _; do
    expect_summary "\`$r\` \`$(gl_sha "$r")\`"
  done < <(grep -v '^#' "$HIST_FILE")
  # Annotated GitLab-only tag reports its peeled commit too.
  expect_summary "\`refs/tags/recovery/pnpm-action-setup-6.1.0-22d11d98\` \`$(gl_sha refs/tags/recovery/pnpm-action-setup-6.1.0-22d11d98)\` (annotated tag; peeled \`$(gl_sha 'refs/tags/recovery/pnpm-action-setup-6.1.0-22d11d98^{commit}')\`)"
  [ "$(grep -c '^  - `refs/' "$OUT/summary.md")" = "16" ] || note_fail "destination-only report should list exactly 16 refs"
  expect_no_summary "refs/heads/feature/a\` \`"
}

########################################################################
# Static configuration tests on the real workflow YAML
########################################################################

cfg_check() {
  # cfg_check <check-name>: run one static check against $WORKFLOW
  local out
  out=$(python3 "$HERE/check-workflow-config.py" "$WORKFLOW" "$1" 2>&1) || { note_fail "$out"; return; }
  echo "    $out"
}
test_cfg_delete_trigger() { cfg_check delete-trigger; }
test_cfg_trigger_unfiltered() { cfg_check no-trigger-filters; }
test_cfg_concurrency_queue_max() { cfg_check queue-max; }
test_cfg_concurrency_cancel_in_progress_false() { cfg_check cancel-false; }
test_cfg_concurrency_group() { cfg_check group; }
test_cfg_permissions_read_only() { cfg_check permissions; }
test_cfg_no_expressions_in_run() { cfg_check no-run-expressions; }

test_cfg_yaml_on_parsed_as_boolean() {
  # Documents the YAML 1.1 trap the checks handle: PyYAML loads `on:` as True.
  python3 - "$WORKFLOW" <<'PY' || note_fail "expected PyYAML to load the unquoted on: key as boolean True"
import sys, yaml
wf = yaml.safe_load(open(sys.argv[1]))
sys.exit(0 if True in wf and "on" not in wf else 1)
PY
}

test_cfg_negative_controls() {
  # Each mutated copy of the real workflow must fail exactly the named check;
  # each positive control (equivalent spellings) must pass every check.
  local d="$T/cfg" name check out
  mkdir -p "$d"
  python3 - "$WORKFLOW" "$d" <<'PY' || { note_fail "could not build config mutants"; return; }
import sys
src, out = sys.argv[1:3]
s = open(src).read()
def m(name, a, b):
    assert s.count(a) == 1, (name, a)
    open(f"{out}/{name}.yml", "w").write(s.replace(a, b))
on = "on:\n  push:\n  delete:\n  workflow_dispatch:\n"
conc = "concurrency:\n  group: gitlab-mirror\n  cancel-in-progress: false\n  queue: max\n"
# negative controls: NAME__CHECK-EXPECTED-TO-FAIL
m("N01-delete-removed__delete-trigger", on, "on:\n  push:\n  workflow_dispatch:\n")
m("N02-delete-commented__delete-trigger", on, "on:\n  push:\n  # delete:\n  workflow_dispatch:\n")
m("N03-delete-renamed-deleted__delete-trigger", on, "on:\n  push:\n  deleted:\n  workflow_dispatch:\n")
m("N04-delete-branch-filter__no-trigger-filters", on, "on:\n  push:\n  delete:\n    branches: [main]\n  workflow_dispatch:\n")
m("N05-push-tag-filter__no-trigger-filters", on, "on:\n  push:\n    tags: ['v*']\n  delete:\n  workflow_dispatch:\n")
m("N06-queue-removed__queue-max", conc, "concurrency:\n  group: gitlab-mirror\n  cancel-in-progress: false\n")
m("N07-queue-single__queue-max", conc, conc.replace("queue: max", "queue: single"))
m("N08-queue-MAX-case__queue-max", conc, conc.replace("queue: max", "queue: MAX"))
m("N09-cancel-true__cancel-false", conc, conc.replace("cancel-in-progress: false", "cancel-in-progress: true"))
m("N10-cancel-string__cancel-false", conc, conc.replace("cancel-in-progress: false", "cancel-in-progress: 'false'"))
m("N11-cancel-removed__cancel-false", conc, conc.replace("  cancel-in-progress: false\n", ""))
m("N12-cancel-expression__cancel-false", conc, conc.replace("cancel-in-progress: false", "cancel-in-progress: ${{ github.event_name == 'push' }}"))
m("N13-group-renamed__group", conc, conc.replace("group: gitlab-mirror", "group: gitlab-mirror-${{ github.ref }}"))
m("N14-group-per-event__group", conc, conc.replace("group: gitlab-mirror", "group: gitlab-mirror-delete"))
m("N15-concurrency-scalar__group", conc, "concurrency: gitlab-mirror\n")
m("N16-on-quoted-no-delete__delete-trigger", on, '"on":\n  push:\n  workflow_dispatch:\n')
m("N17-permissions-write__permissions", "permissions:\n  contents: read\n", "permissions:\n  contents: write\n")
m("N18-expression-in-run__no-run-expressions", '          DEST="https://oauth2:${GITLAB_TOKEN}@gitlab.com/Sami-Gor/${REPO_NAME}.git"\n          SRC=', '          DEST="https://oauth2:${GITLAB_TOKEN}@gitlab.com/Sami-Gor/${REPO_NAME}.git"\n          echo "${{ github.event.ref }}"\n          SRC=')
# positive controls: equivalent spellings that must still pass every check
m("P01-on-quoted", on, '"on":\n  push:\n  delete:\n  workflow_dispatch:\n')
m("P02-delete-empty-map", on, "on:\n  push: {}\n  delete: {}\n  workflow_dispatch:\n")
m("P03-concurrency-reordered", conc, "concurrency:\n  queue: max\n  cancel-in-progress: false\n  group: 'gitlab-mirror'\n")
PY
  local n_neg=0 n_pos=0
  for f in "$d"/N*.yml; do
    name=$(basename "$f" .yml); check=${name##*__}
    out=$(python3 "$HERE/check-workflow-config.py" "$f" "$check" 2>&1) && note_fail "negative control $name passed check $check"
    printf '%s\n' "$out" | grep -q "^FAIL $check" || note_fail "negative control $name: expected 'FAIL $check', got: $out"
    # The same mutant must also fail the full static check set.
    python3 "$HERE/check-workflow-config.py" "$f" all >/dev/null 2>&1 && note_fail "negative control $name passed 'all'"
    n_neg=$((n_neg + 1))
  done
  for f in "$d"/P*.yml; do
    out=$(python3 "$HERE/check-workflow-config.py" "$f" all 2>&1) || note_fail "positive control $(basename "$f") failed: $out"
    n_pos=$((n_pos + 1))
  done
  echo "    negative controls rejected: $n_neg/18; positive controls accepted: $n_pos/3"
  if [ "$n_neg" != "18" ] || [ "$n_pos" != "3" ]; then note_fail "control count mismatch"; fi
}

########################################################################
# Regression tests: behaviour that predates delete-event support
########################################################################

test_reg_push_fast_forward() {
  local new; new=$(new_commit "$T/github.git" refs/heads/feature/b "ff")
  gh_git update-ref refs/heads/feature/b "$new"
  run_job push refs/heads/feature/b '{"ref": "refs/heads/feature/b", "deleted": false}'
  expect_steps success success success
  [ "$(gl_sha refs/heads/feature/b)" = "$new" ] || note_fail "feature/b not fast-forwarded"
  expect_summary "Default-branch verification: not applicable to refs/heads/feature/b"
}

test_reg_push_forced_update_rebased_branch() {
  local old new; old=$(gl_sha refs/heads/feature/b)
  new=$(new_commit "$T/github.git" refs/heads/release/x "rebased b")
  gh_git update-ref refs/heads/feature/b "$new"
  run_job push refs/heads/feature/b '{"ref": "refs/heads/feature/b", "deleted": false}'
  expect_steps success success success
  expect_dest_change "- refs/heads/feature/b $old
+ refs/heads/feature/b $new"
  grep -Fq '[+refs/heads/feature/b:refs/heads/feature/b]' <<<"$(gitlab_pushes)" || note_fail "forced branch refspec not used"
}

test_reg_push_dependabot_skipped() {
  run_job push refs/heads/dependabot/npm_and_yarn/foo-1.2.3 '{"ref": "refs/heads/dependabot/npm_and_yarn/foo-1.2.3", "deleted": false}'
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_push
}

test_reg_push_main_and_verify() {
  local new; new=$(new_commit "$T/github.git" refs/heads/main "main ff")
  gh_git update-ref refs/heads/main "$new"
  run_job push refs/heads/main '{"ref": "refs/heads/main", "deleted": false}'
  expect_steps success success success
  [ "$(gl_sha refs/heads/main)" = "$new" ] || note_fail "main not updated"
  expect_summary "### Default-branch verification"
}

test_reg_push_rewritten_main_rejected_by_protection() {
  local new; new=$(new_commit "$T/github.git" refs/heads/release/x "rewritten main")
  gh_git update-ref refs/heads/main "$new"
  run_job push refs/heads/main '{"ref": "refs/heads/main", "deleted": false}'
  expect_steps success failure failure
  expect_dest_unchanged
}

test_reg_push_new_tag() {
  gh_git update-ref refs/tags/v1.1 "$(gh_sha refs/heads/main)"
  run_job push refs/tags/v1.1 '{"ref": "refs/tags/v1.1", "deleted": false}'
  expect_steps success success success
  [ "$(gl_sha refs/tags/v1.1)" = "$(gh_sha refs/tags/v1.1)" ] || note_fail "tag not published"
}

test_reg_push_deleted_branch_fallback() {
  local old; old=$(gl_sha refs/heads/feature/a)
  gh_git update-ref -d refs/heads/feature/a
  run_job push refs/heads/feature/a '{"ref": "refs/heads/feature/a", "deleted": true}'
  expect_steps success success success
  expect_dest_change "- refs/heads/feature/a $old"
  expect_summary "Default-branch verification: skipped for deleted ref"
}

test_reg_push_deleted_already_absent() {
  gh_git update-ref -d refs/heads/feature/a
  gl_git update-ref -d refs/heads/feature/a
  run_job push refs/heads/feature/a '{"ref": "refs/heads/feature/a", "deleted": true}'
  expect_steps success success success
  expect_no_gitlab_push
}

test_reg_push_deleted_dependabot_ignored() {
  run_job push refs/heads/dependabot/npm_and_yarn/zod-4.6.6 '{"ref": "refs/heads/dependabot/npm_and_yarn/zod-4.6.6", "deleted": true}'
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_push
}

test_reg_push_deleted_default_branch_refused() {
  run_job push refs/heads/main '{"ref": "refs/heads/main", "deleted": true}'
  [ "$(step_status 1)" = "failure" ] || note_fail "default-branch push deletion not refused"
  expect_dest_unchanged
  expect_no_gitlab_push
}

test_reg_push_deleted_tag_ignored() {
  gh_git update-ref -d refs/tags/v0.9
  run_job push refs/tags/v0.9 '{"ref": "refs/tags/v0.9", "deleted": true}'
  expect_steps success success success
  expect_dest_unchanged
  expect_no_gitlab_push
}

test_reg_full_sync_publishes_and_preserves_gitlab_only() {
  local new nb; new=$(new_commit "$T/github.git" refs/heads/release/x "rebased b2")
  gh_git update-ref refs/heads/feature/b "$new"
  nb=$(gh_sha refs/heads/main)
  gh_git update-ref refs/heads/feature/new "$nb"
  gh_git update-ref refs/tags/v1.2 "$nb"
  gh_git update-ref -d refs/heads/release/x   # deleted on GitHub, never pruned by full sync
  run_job schedule refs/heads/main '{}'
  expect_steps success success success
  local oldb; oldb=$(awk '$1=="refs/heads/feature/b"{print $2}' "$OUT/gitlab-before.txt")
  expect_dest_change "- refs/heads/feature/b $oldb
+ refs/heads/feature/b $new
+ refs/heads/feature/new $nb
+ refs/tags/v1.2 $nb"
  [ -z "$(gl_sha refs/heads/dependabot/npm_and_yarn/foo-1.2.3)" ] || note_fail "Dependabot branch was published"
  expect_summary "### Final verification"
  expect_summary "missing: 0; mismatched: 0"
  grep -Eq '\[--mirror\]|\[--prune\]|\[:refs/' <<<"$(gitlab_pushes)" && note_fail "full sync issued a destructive push"
}

test_reg_full_sync_workflow_dispatch() {
  run_job workflow_dispatch refs/heads/main '{}'
  expect_steps success success success
  expect_dest_unchanged
  expect_summary "### Final verification"
  expect_summary "### Default-branch verification"
}

test_reg_full_sync_moved_tag_not_forced() {
  gh_git update-ref refs/tags/v0.9 "$(gh_sha refs/heads/feature/a)"
  run_job schedule refs/heads/main '{}'
  [ "$(step_status 1)" = "failure" ] || note_fail "moved tag should fail full-sync verification"
  [ "$(gl_sha refs/tags/v0.9)" != "$(gh_sha refs/tags/v0.9)" ] || note_fail "tag was force-moved"
  expect_summary "Mismatched: \`refs/tags/v0.9\`"
}

test_reg_full_sync_redaction_on_listing_failure() {
  touch "$T/mock/fail-ls-remote-gitlab"
  run_job schedule refs/heads/main '{}'
  [ "$(step_status 1)" = "failure" ] || note_fail "listing failure should fail full sync"
  expect_output "oauth2:***@gitlab.com"
}

########################################################################

echo "Workflow under test: $WORKFLOW"
echo "Suite: $SUITE"
echo "Historical GitLab-only refs: $HIST_COUNT from $(basename "$HIST_FILE"), mode=$HIST_MODE${HIST_OBJECTS:+ (objects: $HIST_OBJECTS)}"
for t in $(declare -F | awk '{print $3}' | grep '^test_reg_'); do run_test regression "$t"; done
for t in $(declare -F | awk '{print $3}' | grep '^test_cfg_'); do run_test new "$t"; done
for t in $(declare -F | awk '{print $3}' | grep '^test_' | grep -v '^test_reg_' | grep -v '^test_cfg_'); do run_test new "$t"; done

echo
if [ -e "$WORKROOT/historical-map.tsv" ]; then
  echo "Historical ref seeding map (ref, kind, audited oid, audited peeled, seeded oid, seeded peeled):"
  sed 's/^/  /' "$WORKROOT/historical-map.tsv"
  if [ -n "${MIRROR_TEST_MAPPING_OUT:-}" ]; then cp "$WORKROOT/historical-map.tsv" "$MIRROR_TEST_MAPPING_OUT"; fi
fi
echo "Historical-ref integrity checks: $hist_checks job(s), 16 refs each"
echo "Passed: $pass_count  Failed: $fail_count"
if (( fail_count > 0 )); then
  printf 'Failed: %s\n' "${failed_tests[@]}"
  exit 1
fi
exit 0
