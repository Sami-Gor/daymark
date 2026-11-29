#!/usr/bin/env python3
"""Static checks on the real mirror workflow YAML (test-only helper).

Usage: check-workflow-config.py <workflow.yml> <check> [<check> ...]
       check-workflow-config.py <workflow.yml> all

Checks:
  delete-trigger      `delete` is a trigger under `on:`
  no-trigger-filters  `push`/`delete` carry no branch/tag/path filters
  queue-max           concurrency.queue == "max"
  cancel-false        concurrency.cancel-in-progress is the boolean false
  group               concurrency.group == "gitlab-mirror"
  permissions         permissions == {contents: read}
  no-run-expressions  no ${{ ... }} inside any run: block

PyYAML implements YAML 1.1, where an unquoted `on` key is parsed as the
boolean True. The trigger lookup therefore accepts either the True key or the
string "on", and refuses a file that somehow has both.
Exit status: 0 all requested checks passed, 1 a check failed, 2 usage error.
"""
import sys

import yaml

ALL = ["delete-trigger", "no-trigger-filters", "queue-max", "cancel-false",
       "group", "permissions", "no-run-expressions"]


def triggers(wf):
    keys = [k for k in wf if k is True or k == "on"]
    if len(keys) != 1:
        raise AssertionError(f"expected exactly one `on:` key (True or 'on'), found {len(keys)}")
    on = wf[keys[0]]
    if isinstance(on, str):
        return {on: None}
    if isinstance(on, list):
        return {e: None for e in on}
    if isinstance(on, dict):
        return on
    raise AssertionError(f"unsupported `on:` value type {type(on).__name__}")


def concurrency(wf):
    c = wf.get("concurrency")
    if not isinstance(c, dict):
        raise AssertionError(f"workflow-level concurrency must be a mapping, got {c!r}")
    return c


def check(wf, name):
    if name == "delete-trigger":
        t = triggers(wf)
        if "delete" not in t:
            raise AssertionError(f"`delete` is not a trigger; triggers are {sorted(map(str, t))}")
    elif name == "no-trigger-filters":
        t = triggers(wf)
        for ev in ("push", "delete"):
            if ev not in t:
                raise AssertionError(f"`{ev}` is not a trigger")
            cfg = t[ev]
            if cfg not in (None, {}):
                raise AssertionError(f"`{ev}` has filters/config {cfg!r}; it must be unfiltered")
    elif name == "queue-max":
        q = concurrency(wf).get("queue")
        if q != "max":
            raise AssertionError(f"concurrency.queue must be 'max', got {q!r}")
    elif name == "cancel-false":
        c = concurrency(wf)
        if "cancel-in-progress" not in c:
            raise AssertionError("concurrency.cancel-in-progress is missing (must be explicit false)")
        v = c["cancel-in-progress"]
        if v is not False:
            raise AssertionError(f"concurrency.cancel-in-progress must be boolean false, got {v!r}")
    elif name == "group":
        g = concurrency(wf).get("group")
        if g != "gitlab-mirror":
            raise AssertionError(f"concurrency.group must be 'gitlab-mirror', got {g!r}")
    elif name == "permissions":
        p = wf.get("permissions")
        if p != {"contents": "read"}:
            raise AssertionError(f"permissions must be {{contents: read}}, got {p!r}")
    elif name == "no-run-expressions":
        for job_id, job in (wf.get("jobs") or {}).items():
            for i, step in enumerate(job.get("steps") or []):
                if "${{" in str(step.get("run", "")):
                    raise AssertionError(f"jobs.{job_id}.steps[{i}] interpolates ${{{{ }}}} inside run:")
    else:
        print(f"unknown check: {name}", file=sys.stderr)
        sys.exit(2)


def main():
    if len(sys.argv) < 3:
        print(__doc__, file=sys.stderr)
        return 2
    path, names = sys.argv[1], sys.argv[2:]
    if names == ["all"]:
        names = ALL
    with open(path, encoding="utf-8") as fh:
        wf = yaml.safe_load(fh)
    if not isinstance(wf, dict):
        print("FAIL: workflow is not a mapping")
        return 1
    failed = 0
    for n in names:
        try:
            check(wf, n)
            print(f"ok   {n}")
        except AssertionError as e:
            failed += 1
            print(f"FAIL {n}: {e}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
