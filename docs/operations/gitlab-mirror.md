# GitLab mirror

GitHub is the source of truth. The Mirror to GitLab workflow
(`.github/workflows/mirror-to-gitlab.yml`) publishes this repository to
<https://gitlab.com/Sami-Gor/daymark> on every push, on an hourly schedule,
and when someone runs it by hand.

## Branch updates

Branch updates use a force refspec (`+refs/heads/*:refs/heads/*`). A rebase
or other force-push on GitHub replaces the GitLab branch tip. A non-force
push is rejected with `fetch first` when GitLab still has the old history.

`main` uses that same refspec, so a fast-forward on GitHub moves GitLab
`main` to the same commit. GitLab decides whether an update is a force push
by ancestry. Protected `main` has "Allowed to force push" turned off, so a
fast-forward still lands and a rewrite of protected history is rejected.
This workflow does not bypass that rule.

Tags are pushed without force. The mirror does not move or delete them.

Dependabot branches (`refs/heads/dependabot/*`) are not published.

## Deletions

When GitHub deletes a branch other than the default branch, the workflow
deletes that same branch on GitLab. It refuses to delete the default branch.
A deleted tag is left on GitLab. The hourly sync does not prune refs that
exist only on GitLab, so a branch removed from GitHub before this behaviour
existed stays until someone deletes it there.

## Protected branches other than main

Only `main` is protected today, so a rebased feature branch can be
force-updated. If a non-`main` branch is protected later, turn on "Allowed
to force push" for the mirror token's role on that branch. Otherwise a
rebased push is rejected again. Leave force push disabled on `main`.
