import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HOOK_DIR = Path(__file__).resolve().parent.parent / "hooks"
HOOK_SCRIPT = HOOK_DIR / "session_start.py"
sys.path.insert(0, str(HOOK_DIR))
import session_start  # noqa: E402


class TestGravitySessionStartHook(unittest.TestCase):
    def run_hook(self, payload: dict) -> dict:
        proc = subprocess.run(
            [sys.executable, str(HOOK_SCRIPT)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            check=True,
        )
        return json.loads(proc.stdout.strip() or "{}")

    def test_silent_outside_gravity_vault(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            result = self.run_hook({"cwd": tmp, "workspacePaths": [tmp]})
            self.assertEqual(result, {})

    def test_fresh_vault_zero_folder_start(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            plugin_dir = Path(tmp) / ".obsidian" / "plugins" / "gravity-agent"
            plugin_dir.mkdir(parents=True)
            result = self.run_hook({"cwd": tmp})
            self.assertIn("injectSteps", result)
            msg = result["injectSteps"][0]["systemMessage"]["systemMessage"]
            self.assertIn("Fresh Vault", msg)
            self.assertIn("zero-folder start", msg)

    def test_loads_single_brain_md_and_playbooks_index(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            gravity_dir = Path(tmp) / "_gravity"
            gravity_dir.mkdir()
            (gravity_dir / "brain.md").write_text(
                "# Gravity Brain\n- [2026-12-09 | origin:user_explicit | expires:+90d] Prefers flat notes until clusters emerge.\n",
                encoding="utf-8",
            )
            playbooks = gravity_dir / "playbooks"
            playbooks.mkdir()
            (playbooks / "meeting-notes.md").write_text(
                "---\nname: Meeting Notes\ndescription: Extract action items and attendees.\n---\n# Body\n",
                encoding="utf-8",
            )

            result = self.run_hook({"cwd": tmp})
            msg = result["injectSteps"][0]["systemMessage"]["systemMessage"]
            self.assertIn("Prefers flat notes until clusters emerge", msg)
            self.assertIn("Meeting Notes", msg)
            self.assertIn("Extract action items and attendees", msg)

    def test_respects_character_budget_and_keeps_tail(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            gravity_dir = Path(tmp) / "_gravity"
            gravity_dir.mkdir()
            old_lines = "\n".join(f"- [2026-01-01] old fact #{i} " + ("x" * 60) for i in range(80))
            newest = "- [2026-12-09] CRITICAL NEWEST PREFERENCE"
            (gravity_dir / "brain.md").write_text(f"{old_lines}\n{newest}\n", encoding="utf-8")

            result = self.run_hook({"cwd": tmp})
            msg = result["injectSteps"][0]["systemMessage"]["systemMessage"]
            self.assertIn("CRITICAL NEWEST PREFERENCE", msg)
            self.assertLess(len(msg), 6500)

    def test_graduated_memory_layout(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            mem_dir = Path(tmp) / "_gravity" / "memory"
            mem_dir.mkdir(parents=True)
            (mem_dir / "user_model.md").write_text("# User Model\n- Concise bullets.\n", encoding="utf-8")
            (mem_dir / "vault_ontology.md").write_text("# Taxonomy\n- Projects/ holds active work.\n", encoding="utf-8")
            (mem_dir / "feedback_log.md").write_text("- [2026-12-09] [REJECTED] Too many tags.\n", encoding="utf-8")

            result = self.run_hook({"cwd": tmp})
            msg = result["injectSteps"][0]["systemMessage"]["systemMessage"]
            self.assertIn("Concise bullets", msg)
            self.assertIn("Projects/ holds active work", msg)
            self.assertIn("Too many tags", msg)

    def test_core_memory_injection_never_exceeds_2500_byte_budget(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            gravity_dir = Path(tmp) / "_gravity"
            gravity_dir.mkdir()
            # Oversized brain.md including multi-byte UTF-8 characters
            lines = [
                f"- [2026-12-09 | origin:user_explicit | expires:2027-03-09] Rule #{i}: ☕ café résumé — " + ("z" * 80)
                for i in range(60)
            ]
            (gravity_dir / "brain.md").write_text("\n".join(lines), encoding="utf-8")

            core_block = session_start.build_core_memory_block(Path(tmp))
            self.assertLessEqual(
                len(core_block.encode("utf-8")),
                2500,
                f"Core memory injection exceeded 2.5 KB budget: {len(core_block.encode('utf-8'))} bytes",
            )
            self.assertIn("Rule #59", core_block)

    def test_graduated_core_memory_never_exceeds_2500_byte_budget(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            mem_dir = Path(tmp) / "_gravity" / "memory"
            mem_dir.mkdir(parents=True)
            (mem_dir / "user_model.md").write_text(
                "\n".join(f"- User preference {i}: " + ("a" * 90) for i in range(40)),
                encoding="utf-8",
            )
            (mem_dir / "vault_ontology.md").write_text(
                "\n".join(f"- Cluster {i}: " + ("b" * 90) for i in range(40)),
                encoding="utf-8",
            )

            core_block = session_start.build_core_memory_block(Path(tmp))
            self.assertLessEqual(len(core_block.encode("utf-8")), 2500)


if __name__ == "__main__":
    unittest.main()
