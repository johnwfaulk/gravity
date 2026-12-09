import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRAIN_CHAR_BUDGET,
  VaultMemoryManager,
  applyMemoryUpdatesToMarkdown,
} from "../src/memory/vaultBootstrap";
import { DEFAULT_SETTINGS } from "../src/types";

describe("VaultMemoryManager & governed brain updates", () => {
  it("starts with zero folders in the vault until actual learning is recorded", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-vault-"));
    const mgr = new VaultMemoryManager(vault, "gravity-agent", () => DEFAULT_SETTINGS);

    expect(mgr.hasBrainFile()).toBe(false);
    expect(fs.existsSync(path.join(vault, "_gravity"))).toBe(false);

    await mgr.applyMemoryUpdates([
      {
        action: "accept",
        section: "user_model",
        text: "Prefers flat notes at first until clusters form",
        origin: "user_explicit",
        sourceNote: "Welcome.md",
      },
    ]);

    expect(mgr.hasBrainFile()).toBe(true);
    const brain = mgr.readBrain();
    expect(brain).toContain("origin:user_explicit");
    expect(brain).toContain("[[Welcome]]");
  });

  it("enforces the 2,500-char budget and archives superseded or oldest bullets", () => {
    const updates = Array.from({ length: 40 }, (_, i) => ({
      action: "accept" as const,
      section: "active_focus" as const,
      text: `Long evolving focus item number ${i} with plenty of descriptive detail to trigger compaction`,
      origin: "vault_note" as const,
    }));

    const { markdown, archived } = applyMemoryUpdatesToMarkdown("", updates, new Date("2026-12-09T00:00:00Z"));
    expect(markdown.length).toBeLessThanOrEqual(BRAIN_CHAR_BUDGET);
    expect(archived.length).toBeGreaterThan(0);
    expect(markdown).toContain("item number 39");
  });

  it("supports revoking contradicted facts", () => {
    const initial = applyMemoryUpdatesToMarkdown(
      "",
      [
        {
          action: "accept",
          section: "user_model",
          text: "Likes daily folder splits",
          origin: "vault_note",
        },
      ],
      new Date("2026-12-09T00:00:00Z")
    ).markdown;

    const after = applyMemoryUpdatesToMarkdown(
      initial,
      [
        {
          action: "revoke",
          section: "user_model",
          text: "Likes daily folder splits",
          origin: "user_edit",
        },
      ],
      new Date("2026-12-09T00:00:00Z")
    );

    expect(after.markdown).not.toContain("Likes daily folder splits");
    expect(after.archived[0]).toContain("revoked");
  });
});
