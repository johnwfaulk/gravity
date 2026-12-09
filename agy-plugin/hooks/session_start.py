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

MAX_BRAIN_BYTES = 2500
MAX_BRAIN_CHARS = 2500
MAX_SECTION_CHARS = 1800
MAX_FEEDBACK_CHARS = 1200
MAX_PLAYBOOKS_INDEX_CHARS = 900
MAX_TOTAL_CHARS = 5500


def _utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def _truncate_utf8(text: str, max_bytes: int, keep_tail: bool = False) -> str:
    """Truncate text so its UTF-8 byte length is strictly <= max_bytes, snapping to lines."""
    if max_bytes <= 0 or not text:
        return ""
    if _utf8_len(text) <= max_bytes:
        return text

    lines = text.splitlines()
    if keep_tail:
        kept: list[str] = []
        used = 0
        for line in reversed(lines):
            line_bytes = _utf8_len(line) + (1 if kept else 0)
            if used + line_bytes > max_bytes:
                break
            kept.append(line)
            used += line_bytes
        if kept:
            return "\n".join(reversed(kept))
        # Single line larger than max_bytes: hard-slice bytes from tail safely
        raw = text.encode("utf-8")[-max_bytes:]
        return raw.decode("utf-8", errors="ignore").lstrip("\n")

    kept = []
    used = 0
    for line in lines:
        line_bytes = _utf8_len(line) + (1 if kept else 0)
        if used + line_bytes > max_bytes:
            break
        kept.append(line)
        used += line_bytes
    if kept:
        return "\n".join(kept)
    raw = text.encode("utf-8")[:max_bytes]
    return raw.decode("utf-8", errors="ignore").rstrip("\n")


def read_capped(path: Path, limit: int, keep_tail: bool = False) -> str:
    """Read a text file strictly capped to <= `limit` UTF-8 bytes, snapping to line boundaries."""
    try:
        raw_text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""

    cleaned = re.sub(r"<!--.*?-->", "", raw_text, flags=re.DOTALL)
    text = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    if not text or _utf8_len(text) <= limit:
        return text

    if keep_tail:
        notice = "... (older entries truncated; read full brain file for history)\n"
        body_budget = max(0, limit - _utf8_len(notice))
        tail = _truncate_utf8(text, body_budget, keep_tail=True)
        return f"{notice}{tail}" if body_budget > 0 else _truncate_utf8(text, limit, keep_tail=True)

    notice = "\n... (truncated; read full file for details)"
    body_budget = max(0, limit - _utf8_len(notice))
    head = _truncate_utf8(text, body_budget, keep_tail=False)
    return f"{head.rstrip()}{notice}" if body_budget > 0 else _truncate_utf8(text, limit, keep_tail=False)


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


def build_core_memory_block(vault_root: Path) -> str:
    """Build the core injected memory block strictly capped at <= 2,500 bytes (2.5 KB)."""
    gravity_dir = vault_root / "_gravity"
    memory_dir = gravity_dir / "memory"
    user_model = memory_dir / "user_model.md"
    vault_ontology = memory_dir / "vault_ontology.md"
    brain_file = gravity_dir / "brain.md"

    parts: list[str] = []
    if user_model.is_file() or vault_ontology.is_file():
        per_file_budget = MAX_BRAIN_BYTES // 2 - 80 if (user_model.is_file() and vault_ontology.is_file()) else MAX_BRAIN_BYTES - 80
        if user_model.is_file():
            content = read_capped(user_model, min(MAX_SECTION_CHARS, per_file_budget), keep_tail=False)
            if content:
                parts.append(f"### Vault User Model\n{content}")
        if vault_ontology.is_file():
            content = read_capped(vault_ontology, min(MAX_SECTION_CHARS, per_file_budget), keep_tail=False)
            if content:
                parts.append(f"### Vault Emerging Taxonomy\n{content}")
    elif brain_file.is_file():
        heading = "### Gravity Brain\n"
        content = read_capped(brain_file, MAX_BRAIN_BYTES - _utf8_len(heading), keep_tail=True)
        if content:
            parts.append(f"{heading}{content}")

    block = "\n\n".join(parts)
    if _utf8_len(block) > MAX_BRAIN_BYTES:
        block = _truncate_utf8(block, MAX_BRAIN_BYTES, keep_tail=True)
    return block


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

    # Core memory block (strictly <= 2.5 KB)
    core_memory = build_core_memory_block(vault_root)
    if core_memory:
        sections.append(core_memory)
        total_chars += len(core_memory)

    feedback_log = gravity_dir / "memory" / "feedback_log.md"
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
