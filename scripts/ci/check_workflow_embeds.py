#!/usr/bin/env python3
"""Syntax-check the shell (and any embedded Python) in workflow files.

GitHub does not parse a workflow's `run:` scripts until the job runs, so a
shell or Python mistake in a step is only discovered on a paid, slow runner -
sometimes only on the release candidate it was meant to verify. This checker
extracts every block-scalar `run:` from `.github/workflows/*.yml`, substitutes
`${{ ... }}` expressions with an inert placeholder (they are not shell), and
runs `bash -n` on the result. Python heredocs (`python3 - <<'PY'`) are also
compiled with `ast.parse`.

It needs only python3 and bash - no YAML library - because it reads the block
scalars by indentation, which is exactly how YAML block scalars are defined.

Usage:
    python3 scripts/ci/check_workflow_embeds.py [workflow ...]

Exit status is 1 when any block fails to parse.
"""

import ast
import pathlib
import re
import subprocess
import sys
import textwrap

EXPRESSION = re.compile(r"\$\{\{[^}]*\}\}")
RUN_KEY = re.compile(r"^(?P<indent>\s*)(?:-\s+)?run:\s*[|>][-+]?\s*$")
HEREDOC = re.compile(r"<<-?\s*'?([A-Za-z_][A-Za-z0-9_]*)'?")


def blocks(lines):
    """Yield (start_line, shell_text) for every block-scalar `run:` key."""
    index = 0
    while index < len(lines):
        match = RUN_KEY.match(lines[index])
        if not match:
            index += 1
            continue
        key_indent = len(match.group("indent"))
        body = []
        cursor = index + 1
        content_indent = None
        while cursor < len(lines):
            line = lines[cursor]
            if line.strip():
                indent = len(line) - len(line.lstrip())
                if indent <= key_indent:
                    break
                if content_indent is None:
                    content_indent = indent
                body.append(line[content_indent:])
            else:
                body.append("")
            cursor += 1
        yield index + 1, "\n".join(body).rstrip("\n")
        index = cursor


def python_heredocs(shell):
    """Yield embedded Python heredoc bodies, mirrored from the shell."""
    lines = shell.splitlines()
    index = 0
    while index < len(lines):
        match = HEREDOC.search(lines[index])
        if not match:
            index += 1
            continue
        delimiter = match.group(1)
        body = []
        cursor = index + 1
        while cursor < len(lines) and lines[cursor].strip() != delimiter:
            body.append(lines[cursor])
            cursor += 1
        if delimiter in {"PY", "PYTHON", "python", "py"}:
            yield index + 1, textwrap.dedent("\n".join(body))
        index = cursor + 1


def check(path: pathlib.Path) -> list:
    problems = []
    lines = path.read_text().splitlines()
    for start, shell in blocks(lines):
        sanitized = EXPRESSION.sub("EXPR", shell)
        completed = subprocess.run(
            ["bash", "-n"], input=sanitized, capture_output=True, text=True
        )
        if completed.returncode != 0:
            problems.append(
                f"{path}:{start}: shell syntax error: {completed.stderr.strip()}"
            )
        for offset, body in python_heredocs(sanitized):
            try:
                ast.parse(body)
            except SyntaxError as exc:
                problems.append(
                    f"{path}:{start + offset}: python syntax error: {exc.msg} (line {exc.lineno})"
                )
    return problems


def main(argv):
    paths = [pathlib.Path(arg) for arg in argv[1:]]
    if not paths:
        # `._*` files are macOS resource forks, not workflows.
        paths = [
            path
            for path in sorted(pathlib.Path(".github/workflows").glob("*.yml"))
            if not path.name.startswith("._")
        ]
    problems = []
    for path in paths:
        problems.extend(check(path))
        print(f"checked {path}")
    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        return 1
    print("all embedded shell and python blocks parse")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
