"""MkDocs hooks for the meshcord docs site (wired via `hooks:` in mkdocs.yml).

Docs pages link to repository files outside `docs/` (e.g. `../package.json`,
`../.github/workflows/tests.yaml`). Those links work on GitHub but not on the
published site, so rewrite them to GitHub URLs at build time instead of changing the source markdown.
"""

import os
import posixpath
import re
import subprocess
from pathlib import Path

_LINK_RE = re.compile(r"(\]\()([^)\s]+)((?:\s+\"[^\"]*\")?\))")
_FENCE_RE = re.compile(r"^\s*(```|~~~)")
_SCHEME_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")


def on_config(config):
    revision = os.environ.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[0-9a-f]{40,64}", revision):
        try:
            revision = subprocess.check_output(
                ["git", "rev-parse", "--verify", "HEAD"],
                cwd=Path(config.config_file_path).parent,
                stderr=subprocess.DEVNULL,
                text=True,
            ).strip()
        except (OSError, subprocess.CalledProcessError):
            revision = "main"
    config.extra["source_revision"] = revision
    return config


def _rewrite_target(target: str, page_dir: str, repo_blob_base: str) -> str:
    if target.startswith("#") or _SCHEME_RE.match(target):
        return target
    path, sep, anchor = target.partition("#")
    if not path:
        return target
    repo_path = posixpath.normpath(posixpath.join("docs", page_dir, path))
    if repo_path.startswith("docs/"):
        return target
    return f"{repo_blob_base}{repo_path}{sep}{anchor}"


def on_page_markdown(markdown, page, config, files):  # noqa: ARG001 - MkDocs hook signature
    page_dir = posixpath.dirname(page.file.src_uri)
    repo_blob_base = f"{config.repo_url.rstrip('/')}/blob/{config.extra['source_revision']}/"
    out = []
    in_fence = False
    for line in markdown.split("\n"):
        if _FENCE_RE.match(line):
            in_fence = not in_fence
        if not in_fence:
            line = _LINK_RE.sub(
                lambda m: f"{m.group(1)}{_rewrite_target(m.group(2), page_dir, repo_blob_base)}{m.group(3)}",
                line,
            )
        out.append(line)
    return "\n".join(out)
