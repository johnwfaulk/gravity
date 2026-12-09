#!/usr/bin/env python3
"""Antigravity SessionStart hook that auto-injects vault-local Gravity memory.

Vault-agnostic & zero-clutter:
- Inspects `workspacePaths` and `cwd` from the hook payload.
- Only activates when a Gravity-enabled vault is detected (`_gravity/` or
  `.obsidian/plugins/gravity-agent/`). Outside a Gravity vault, emits `{}`.
- Starts with a single `_gravity/brain.md` and seamlessly scales up if Gravity
  later graduates into `_gravity/memory/` and `_gravity/playbooks/`.
- Enforces strict character budgets so live turns remain fast and prefix-cacheable.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlparse

MAX_BRAIN_CHARS = 2500
MAX_SECTION_CHARS = 1800
MAX_FEEDBACK_CHARS = 1200
MAX_PLAYBOOKS_INDEX_CHARS = 900
MAX_TOTAL_CHARS = 5500


def read_capped(path: Path, limit: int, keep_tail: bool = False) -> str:
    """Read a text file capped to `limit` chars, snapping to line boundaries."""
    try:
        raw_text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""

    cleaned = re.sub(r"<!--.*?-->", "", raw_text, flags=re.DOTALL)
    text = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    if not text or len(text) <= limit:
        return text

    if keep_tail:
        tail = text[-limit:]
        if text[-limit - 1] != "\n":
            nl = tail.find("\n")
            if nl != -1 and nl < len(tail) - 1:
                tail = tail[nl + 1 :]
        tail = tail.lstrip("\n")
        return f"... (older entries truncated; read {path} for full content)\n{tail}"

    head = text[:limit]
    if text[limit] != "\n":
        nl = head.rfind("\n")
        if nl > 0:
            head = head[:nl]
    return f"{head.rstrip()}\n... (truncated; read {path} for full content)"


def normalize_root_path(raw: str) -> Path | None:
    raw = raw.strip()
    if not raw:
        return None
    if raw.startswith("file://"):
        path_str = unquote(urlparse(raw).path)
    else:
        path_str = raw
    return Path(path_str) if path_str else None


def find_gravity_vault_root(start: Path) -> Path | None:
    """Walk up from `start` until a Gravity vault root is found, stopping at `~`."""
    home = Path.home().resolve()
    try:
        cur = start.expanduser().resolve()
    except OSError:
        return None
    if cur.is_file():
        cur = cur.parent

    while True:
        has_gravity_dir = (cur / "_gravity").is_dir()
        has_gravity_plugin = (cur / ".obsidian" / "plugins" / "gravity-agent").exists()
        if has_gravity_dir or has_gravity_plugin:
            return cur
        if cur == home or cur == cur.parent:
            break
        cur = cur.parent

    return None


def summarize_playbooks(playbooks_dir: Path, limit: int) -> str:
    """Build a progressive-disclosure index of vault playbooks (name + description only)."""
    if not playbooks_dir.is_dir():
        return ""
    lines: list[str] = []
    for md_file in sorted(playbooks_dir.glob("*.md")):
        try:
            text = md_file.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        title = md_file.stem
        desc = ""
        fm_match = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, flags=re.DOTALL)
        if fm_match:
            fm = fm_match.group(1)
            name_m = re.search(r"^name:\s*(.+)$", fm, flags=re.MULTILINE)
            desc_m = re.search(r"^description:\s*(.+)$", fm, flags=re.MULTILINE)
            if name_m:
                title = name_m.group(1).strip().strip("\"'")
            if desc_m:
                desc = desc_m.group(1).strip().strip("\"'")
        if not desc:
            for line in text.splitlines():
                stripped = line.strip()
                if stripped and not stripped.startswith("#") and stripped != "---":
                    desc = stripped[:140]
                    break
        entry = f"- **{title}** (`{md_file.name}`): {desc}" if desc else f"- **{title}** (`{md_file.name}`)"
        lines.append(entry)

    joined = "\n".join(lines)
    if len(joined) > limit:
        joined = joined[:limit].rsplit("\n", 1)[0] + "\n- ... (more playbooks in _gravity/playbooks/)"
    return joined


def build_vault_context(vault_root: Path) -> str:
    gravity_dir = vault_root / "_gravity"
    sections: list[str] = []
    total_chars = 0

    def append_section(label: str, content: str) -> None:
        nonlocal total_chars
        if not content:
            return
        remaining = MAX_TOTAL_CHARS - total_chars
        if remaining <= 180:
            return
        clipped = content if len(content) <= remaining else content[:remaining].rstrip() + "\n..."
        block = f"### {label}\n{clipped}"
        sections.append(block)
        total_chars += len(block)

    # Graduated layout (_gravity/memory/*) OR lightweight zero-folder layout (_gravity/brain.md)
    memory_dir = gravity_dir / "memory"
    user_model = memory_dir / "user_model.md"
    vault_ontology = memory_dir / "vault_ontology.md"
    feedback_log = memory_dir / "feedback_log.md"
    brain_file = gravity_dir / "brain.md"

    if user_model.is_file() or vault_ontology.is_file():
        if user_model.is_file():
            append_section(
                f"Vault User Model (`{user_model}`)",
                read_capped(user_model, MAX_SECTION_CHARS, keep_tail=False),
            )
        if vault_ontology.is_file():
            append_section(
                f"Vault Emerging Taxonomy (`{vault_ontology}`)",
                read_capped(vault_ontology, MAX_SECTION_CHARS, keep_tail=False),
            )
    elif brain_file.is_file():
        append_section(
            f"Gravity Brain (`{brain_file}`)",
            read_capped(brain_file, MAX_BRAIN_CHARS, keep_tail=True),
        )

    if feedback_log.is_file():
        append_section(
            f"Recent User Feedback (`{feedback_log}`)",
            read_capped(feedback_log, MAX_FEEDBACK_CHARS, keep_tail=True),
        )

    playbooks_index = summarize_playbooks(gravity_dir / "playbooks", MAX_PLAYBOOKS_INDEX_CHARS)
    if playbooks_index:
        append_section("Active Vault Playbooks (read full file only when relevant)", playbooks_index)

    if not sections:
        return (
            f"[Gravity Vault Agent — Fresh Vault (`{vault_root.name}`)]\n"
            "This vault has no `_gravity/brain.md` yet (zero-folder start). "
            "Observe the user's notes organically; create `_gravity/brain.md` lazily only when durable preferences, "
            "emerging clusters, or feedback appear. Never move or edit user notes without a proposal or explicit instruction."
        )

    header = (
        f"[Gravity Vault Agent — Auto-loaded Vault Context (`{vault_root.name}`)]\n"
        "Strict vault scope: apply these memories only to this vault. "
        "Respect the semi-autonomous boundary: free writes inside `_gravity/`; "
        "queue user-note edits, folder moves, and playbook updates as proposals.\n\n"
    )
    return header + "\n\n".join(sections)


def main() -> None:
    try:
        raw_stdin = sys.stdin.read().strip()
        payload = json.loads(raw_stdin) if raw_stdin else {}
    except Exception:
        payload = {}

    if not isinstance(payload, dict):
        payload = {}

    raw_roots: list[str] = []
    workspace_paths = payload.get("workspacePaths")
    if isinstance(workspace_paths, list):
        raw_roots.extend(str(p) for p in workspace_paths if isinstance(p, str) and p)
    cwd = payload.get("cwd")
    if isinstance(cwd, str) and cwd:
        raw_roots.append(cwd)

    vault_root: Path | None = None
    for root_str in raw_roots:
        parsed = normalize_root_path(root_str)
        if parsed is None:
            continue
        found = find_gravity_vault_root(parsed)
        if found is not None:
            vault_root = found
            break

    if vault_root is None:
        print("{}")
        return

    message = build_vault_context(vault_root)
    output = {
        "injectSteps": [
            {
                "systemMessage": {
                    "systemMessage": message,
                }
            }
        ]
    }
    print(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    main()
