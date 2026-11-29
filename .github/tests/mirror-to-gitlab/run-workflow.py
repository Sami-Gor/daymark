#!/usr/bin/env python3
"""Execute the run: steps of .github/workflows/mirror-to-gitlab.yml locally.

Test-only helper for run-tests.sh. It emulates just enough of a GitHub-hosted
runner to execute the workflow's real shell blocks against fake local
repositories:

* job-level and step-level env are merged as Actions does;
* the small, fixed set of ${{ ... }} expressions used in env values is
  resolved from the scenario (any other expression is an error, so a new
  expression cannot slip in untested);
* ${{ ... }} inside a run: block is refused outright (the workflow must pass
  event data through env, never interpolate it into shell);
* the real `on:` block is read (YAML 1.1 turns an unquoted `on` key into the
  boolean True, so both spellings are accepted): an event the workflow does
  not declare produces no run at all, as on GitHub, unless the scenario sets
  "allow_undeclared_event" to exercise the script's own fail-closed branch;
* steps run with `bash -e {0}` (the runner default for an unspecified shell);
  a step without `if:` runs only while every earlier step succeeded, and
  `if: always()` runs regardless.

Network access is never used: run-tests.sh points GIT_CONFIG_GLOBAL at a
config that rewrites the GitHub/GitLab URLs to local bare repositories and
disables every non-file transport.
"""
import json
import os
import re
import subprocess
import sys

import yaml

EXPR = re.compile(r"\$\{\{\s*(.*?)\s*\}\}")


def main() -> int:
    workflow_path, scenario_path, out_dir = sys.argv[1:4]
    with open(scenario_path, encoding="utf-8") as fh:
        sc = json.load(fh)
    with open(workflow_path, encoding="utf-8") as fh:
        wf = yaml.safe_load(fh)

    on_keys = [k for k in wf if k is True or k == "on"]
    if len(on_keys) != 1:
        raise SystemExit("run-workflow.py: workflow must have exactly one on: key")
    on = wf[on_keys[0]]
    if isinstance(on, str):
        declared = [on]
    elif isinstance(on, list):
        declared = list(on)
    else:
        declared = list(on.keys())
    event_declared = sc["event_name"] in declared
    if not event_declared and not sc.get("allow_undeclared_event"):
        with open(os.path.join(out_dir, "result.json"), "w", encoding="utf-8") as fh:
            json.dump({"steps": [], "conclusion": "not_triggered",
                       "declared_triggers": declared, "event_declared": False}, fh, indent=1)
        return 0

    job = wf["jobs"]["mirror"]
    event = sc.get("event", {})
    ctx = {
        "secrets.GITLAB_MIRROR_TOKEN": sc["gitlab_token"],
        "github.token": sc["github_token"],
        "github.event.repository.name": event.get("repository", {}).get("name", ""),
        "github.event.repository.default_branch": event.get("repository", {}).get("default_branch", ""),
        "github.event.deleted": event.get("deleted", ""),
        "github.event.ref": event.get("ref", ""),
        "github.event.ref_type": event.get("ref_type", ""),
    }

    def resolve(value):
        value = "" if value is None else str(value)

        def sub(m):
            key = m.group(1)
            if key not in ctx:
                raise SystemExit(f"run-workflow.py: unsupported expression in env: {key}")
            v = ctx[key]
            if isinstance(v, bool):
                return "true" if v else "false"
            return str(v)

        return EXPR.sub(sub, value)

    base_env = dict(sc["base_env"])
    base_env.update({
        "GITHUB_EVENT_NAME": sc["event_name"],
        "GITHUB_REF": sc["github_ref"],
        "GITHUB_REPOSITORY": sc["repository"],
        "GITHUB_WORKSPACE": sc["workspace"],
        "GITHUB_STEP_SUMMARY": os.path.join(out_dir, "summary.md"),
    })
    for k, v in (job.get("env") or {}).items():
        base_env[k] = resolve(v)

    results = []
    any_failed = False
    for idx, step in enumerate(job["steps"]):
        name = step.get("name", f"step-{idx}")
        script = step.get("run")
        if script is None:
            raise SystemExit(f"run-workflow.py: step {name!r} is not a run: step")
        if "${{" in script:
            raise SystemExit(f"run-workflow.py: step {name!r} interpolates an expression inside run:")
        cond = str(step.get("if", "")).strip()
        if cond not in ("", "always()"):
            raise SystemExit(f"run-workflow.py: unsupported if: {cond}")
        if any_failed and cond != "always()":
            results.append({"name": name, "status": "skipped", "rc": None})
            continue
        env = dict(base_env)
        for k, v in (step.get("env") or {}).items():
            env[k] = resolve(v)
        script_path = os.path.join(out_dir, f"step-{idx}.sh")
        with open(script_path, "w", encoding="utf-8") as fh:
            fh.write(script)
        log_path = os.path.join(out_dir, f"step-{idx}.log")
        with open(log_path, "w", encoding="utf-8") as log:
            proc = subprocess.run(["bash", "-e", script_path], cwd=sc["workspace"], env=env,
                                  stdout=log, stderr=subprocess.STDOUT, timeout=300)
        status = "success" if proc.returncode == 0 else "failure"
        if proc.returncode != 0:
            any_failed = True
        results.append({"name": name, "status": status, "rc": proc.returncode, "log": log_path})

    with open(os.path.join(out_dir, "result.json"), "w", encoding="utf-8") as fh:
        json.dump({"steps": results, "conclusion": "failure" if any_failed else "success",
                   "declared_triggers": declared, "event_declared": event_declared}, fh, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
