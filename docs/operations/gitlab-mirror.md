# GitLab mirror

GitHub is the source of truth. The `Mirror to GitLab` workflow
(`.github/workflows/mirror-to-gitlab.yml`) publishes this repository to
<https://gitlab.com/Sami-Gor/daymark> on every push, on an hourly schedule,
and on manual dispatch. It authenticates to GitLab with
`secrets.GITLAB_MIRROR_TOKEN`, used only in the remote URL and redacted
before any command output is printed.

## What is published

- Every GitHub branch except `refs/heads/dependabot/*`.
- Every GitHub tag.

Branch updates use a forced refspec (`+refs/heads/<branch>`). A rebase or
other force-push on GitHub moves the same branch on GitLab, including when
GitLab still has the previous commit. A fast-forward update is unchanged.
Tags are not force-updated: a moved tag fails that ref until it is reconciled
by hand.

## Deletions

Deleting a branch on GitHub deletes that branch on GitLab. The default branch
is never deleted. Dependabot branch deletions are ignored, and any GitLab copy
is left in place. Tag deletions are not mirrored. The hourly full sync updates
refs that still exist on GitHub; it does not prune refs that exist only on
GitLab.

## Protected branches on GitLab

GitLab protects `main` and disallows force-push. A fast-forward of `main`
still succeeds. A rewritten `main` does not, until a Maintainer turns on
"Allowed to force push" for that protected branch. Other branches are not
protected, so a rebased feature branch updates normally.
