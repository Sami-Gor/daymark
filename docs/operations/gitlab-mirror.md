# GitLab mirror

GitHub is the source of truth. The `Mirror to GitLab` workflow
(`.github/workflows/mirror-to-gitlab.yml`) publishes this repository to
<https://gitlab.com/Sami-Gor/daymark>. It runs on:

- every `push` (branch or tag);
- every `delete` event (a branch or tag deleted on GitHub);
- an hourly schedule (`17 * * * *`), the full synchronisation;
- manual dispatch, which also runs the full synchronisation.

GitHub only starts `delete` runs from the copy of the workflow on the default
branch (`main`), so delete handling takes effect once this workflow is on
`main`.

The workflow authenticates to GitLab with `secrets.GITLAB_MIRROR_TOKEN` and to
GitHub with the job's read-only `github.token` (`permissions: contents: read`).
Both are used only inside remote URLs, and every git output the workflow prints
is passed through a redaction filter first (`oauth2:***@`,
`x-access-token:***@`). GitHub also masks secret values in logs.

## What is published

- Every GitHub branch except `refs/heads/dependabot/*`.
- Every GitHub tag.

Branch updates use a forced refspec (`+refs/heads/<branch>`). A rebase or
other force-push on GitHub moves the same branch on GitLab, including when
GitLab still has the previous commit. A fast-forward update is unchanged.
Tags are not force-updated: a moved tag fails that ref until it is reconciled
by hand.

### How refs are pushed

Every push to GitLab uses `git push --porcelain` with explicit refspecs
(never `--mirror`, `--prune` or a wildcard). How many refs one `git push`
carries depends on the run:

| Run | Refs per `git push` |
| --- | --- |
| Full synchronisation (schedule or manual) | All intended refs, split into batches of up to **40** refs (`BATCH_SIZE`), one `git push` per batch |
| `push` event | Exactly one: the pushed ref (`GITHUB_REF`), e.g. `+refs/heads/<branch>:refs/heads/<branch>` or `refs/tags/<tag>:refs/tags/<tag>`. Dependabot branches are skipped |
| `delete` event for a branch (or a `push` event with `deleted: true`) | Exactly one deletion refspec, `:refs/heads/<branch>`, or nothing when the branch is already absent on GitLab or excluded |
| Stale `delete` event (branch exists on GitHub again) | Exactly one forced update of that branch, `+refs/heads/<branch>:refs/heads/<branch>` |

The batch size of 40 therefore applies only to full-sync publication; push
and delete events never batch other refs with the one they act on.

Any of these pushes that GitLab rate-limits (HTTP 429) is retried, up to 4
attempts in total, after 15 s, 30 s and 60 s plus 0–5 s of random jitter.
Other push failures are not retried. When the retries run out, a push or
delete event run fails; a full-sync batch is left for the final verification,
which fails the run if any intended ref is then missing or different.

## Deletions

### Branch deleted on GitHub (`delete` event)

A GitHub `delete` event identifies the deleted ref with the event payload's
`ref` (the short name, for example `feature/x`) and `ref_type`
(`branch` or `tag`). For a `delete` event, `GITHUB_REF` is the default
branch, **not** the deleted branch, so the workflow never uses it to decide
what to delete. The payload fields reach the shell only through environment
variables (`DELETED_REF`, `DELETED_REF_TYPE`); they are never interpolated
into the script.

For a deleted branch the workflow:

1. Fails without contacting GitLab if `ref` or `ref_type` is missing, if
   `ref_type` is neither `branch` nor `tag`, or if `refs/heads/<ref>`
   fails `git check-ref-format` (or starts with `-`).
2. Leaves Dependabot branches (`dependabot/*`) alone, including any GitLab
   copy, and succeeds.
3. Refuses to delete the default branch and fails the run. It also fails if
   the default branch name is unavailable.
4. Checks the live GitHub branch list for the exact ref. If the branch exists
   on GitHub again (it was recreated before this run was processed), nothing
   is deleted: the current GitHub tip is fetched and force-published to GitLab
   as a normal branch update, and GitLab is verified to match it. If the
   GitHub check itself fails, the run fails and nothing is deleted.
5. Checks GitLab for the exact ref. If it is already absent (for example a
   repeated or retried event), the run reports `already absent` and succeeds
   without pushing. If the GitLab query fails, the run fails without deleting.
6. Deletes only that ref, with a single `git push --porcelain` of the refspec
   `:refs/heads/<branch>`. No `--mirror`, `--prune` or wildcard refspec is
   ever used.
7. Queries GitLab for the exact ref again. The run fails if the ref is still
   present, if that query fails, or if the deletion push failed. A successful
   push alone is not treated as proof.

Each outcome is recorded in the run's job summary.

### Tag deleted on GitHub

Tag deletions are not mirrored. A `delete` event for a tag records
"Tag deletion event received; tag deletion is intentionally not mirrored."
and succeeds without contacting GitLab. GitHub does not create a `delete`
event at all when more than three tags are deleted at once.

### `push` events with `deleted: true`

The older push-event deletion path is kept as a defensive fallback. If GitHub
delivers a `push` event for a deleted branch, it goes through the same checks
as a `delete` event (ref validation, Dependabot exclusion, default-branch
refusal, live GitHub re-check, exact GitLab checks and post-delete
verification). In practice GitHub has not been observed to start push runs for
branch deletions in this repository, which is why the `delete` trigger exists.

### What is never deleted

- The default branch.
- Dependabot branches.
- Tags.
- Refs that exist only on GitLab. The full synchronisation does not prune
  them, and the delete handler acts only on the single branch named by a
  future `delete` event. Branches deleted on GitHub before delete handling was
  added, and other historical GitLab-only refs, stay on GitLab until someone
  removes them by hand.

**Live acceptance status: PASS (30 November 2026).** The controlled test used
the disposable branch `acceptance/mirror-delete-20261130`, created from
merge commit `e1cd0eb03ffdd386c61b2d65ec3e570675ceddcd` (PR #119). The
initial push run [46437872096](https://github.com/Sami-Gor/daymark/actions/runs/46437872096)
succeeded and the branch was confirmed on GitLab at the same SHA. The branch
was then deleted on GitHub. The delete-event run
[46437974077](https://github.com/Sami-Gor/daymark/actions/runs/46437974077)
succeeded, logged the exact branch deletion, and passed its post-delete exact
GitLab ref lookup. A before/after comparison of the complete ref snapshots
(246 GitHub lines and 190 GitLab lines) found no other ref changes:
the disposable branch was absent from both remotes, and `main` remained at
`e1cd0eb` on both. The job summary page text was not separately captured;
the workflow logs and successful post-delete lookup are the retained
acceptance evidence.

## Full synchronisation

The scheduled and manually dispatched runs publish every intended branch and
tag, then list GitLab once and compare every intended ref by exact name and
object ID. The run fails if any intended ref is missing or different on
GitLab.

At the end of each full synchronisation, a **destination-only report** lists
every GitLab branch and tag that does not exist on GitHub (as of the run's
clone), with object IDs (and the peeled commit for annotated tags), grouped
as:

- GitLab-only ordinary branches;
- GitLab-only Dependabot branches (legacy branches excluded from publication);
- GitLab-only tags (retained under the tag policy).

The report is informational only. It never deletes, moves or rewrites a ref,
and destination-only refs do not fail the run.

## Verification scope

| Run | What is verified afterwards |
| --- | --- |
| Full synchronisation | Every intended branch and tag, by exact name and object ID; plus the default branch |
| `push` to the default branch | The default branch on GitLab matches GitHub |
| `push` to any other branch or tag | Only the push result for that ref (porcelain status); no follow-up listing |
| `delete` of a branch | The exact ref is absent on GitLab (or, for a recreated branch, matches the current GitHub tip) |
| `delete` of a tag | Nothing to verify; GitLab is not contacted |

The separate "Verify default branch" step is skipped, with a log and summary
entry, for `delete` events (where `GITHUB_REF` is the default branch, not the
deleted ref) and for push events of deleted refs.

## Scheduling and queueing limits

- **Scheduled runs are best-effort.** GitHub may delay scheduled runs or drop
  them under load, so `17 * * * *` does not guarantee a run every hour.
- **Runs are serialised.** Push, delete and full-sync runs share one
  concurrency group (`gitlab-mirror`) with `cancel-in-progress: false`, so an
  in-progress run is never cancelled by a newer one.
- **The pending queue is finite.** The group uses `queue: max`, which lets up
  to 100 runs wait (processed roughly first-in, first-out by when each started
  waiting). Once 100 runs are pending, further runs are cancelled. Without
  `queue: max`, only one run can wait and each new run cancels the previous
  pending one.
- A cancelled push run is caught up by the next full synchronisation. A
  cancelled `delete` run is **not** recovered automatically, because the full
  synchronisation never prunes; the branch then appears in the full-sync
  destination-only report. Cancelled and failed runs are visible in the
  Actions tab for this workflow, and should be checked there.
- A queued `delete` run re-checks GitHub before deleting, so a run that waited
  while the branch was recreated does not delete the new branch.

## Protected branches on GitLab

GitLab protects `main` and disallows force-push. A fast-forward of `main`
still succeeds. A rewritten `main` does not, until a Maintainer turns on
"Allowed to force push" for that protected branch. Other branches are not
protected, so a rebased feature branch updates normally and an ordinary branch
can be deleted by the mirror. The mirror workflow never changes GitLab's
protection settings.

## Tests

`.github/tests/mirror-to-gitlab/run-tests.sh` has two parts, both reading the
real workflow file:

- static configuration checks (`check-workflow-config.py`) on the parsed YAML:
  the `delete` trigger, unfiltered `push`/`delete`, `concurrency` group
  `gitlab-mirror`, `cancel-in-progress: false`, `queue: max`, read-only
  permissions and no `${{ }}` inside `run:` blocks, each proven against
  mutated copies;
- behaviour tests that run the workflow's real shell steps against local bare
  repositories standing in for GitHub and GitLab, with all network transports
  disabled. The mock GitLab holds all 16 GitLab-only refs recorded by the
  2026-11-29 audit (`historical-gitlab-only-refs.tsv`), and every simulated
  run is checked to leave them unchanged.

It needs bash 4+, git and python3 with PyYAML, and is not wired into CI.
