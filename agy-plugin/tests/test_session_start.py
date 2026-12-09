import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HOOK_SCRIPT = Path(__file__).resolve().parent.parent / "hooks" / "session_start.py"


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


if __name__ == "__main__":
    unittest.main()
