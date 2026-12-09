import { describe, expect, it } from "vitest";
import {
  buildOrphanProposals,
  findOrphanNotes,
  type VaultNoteSnapshot,
} from "../src/memory/vaultAnalyzer";

describe("vaultAnalyzer — orphan notes", () => {
  const nowMs = Date.parse("2026-12-09T12:00:00Z");

  it("identifies orphan notes with zero inbound and zero outbound links and suggests related links", () => {
    const notes: VaultNoteSnapshot[] = [
      {
        path: "Coffee Guide.md",
        content: "Espresso extraction temperature grind ratio pressure. See [[Grinder Notes]].",
        mtimeMs: nowMs,
      },
      {
        path: "Grinder Notes.md",
        content: "Burr alignment for espresso extraction and fine grind calibration.",
        mtimeMs: nowMs,
      },
      {
        path: "Dialing In Shots.md",
        content: "Orphan note about espresso extraction temperature grind ratio calibration.",
        mtimeMs: nowMs,
      },
    ];

    const orphans = findOrphanNotes(notes);
    expect(orphans.map((o) => o.path)).toEqual(["Dialing In Shots.md"]);
    expect(orphans[0].suggestedTargets[0].path).toBe("Coffee Guide.md");

    const proposals = buildOrphanProposals(notes);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      type: "connect-orphan",
      targetPath: "Dialing In Shots.md",
      operation: { kind: "append" },
    });
    expect(proposals[0].operation.content).toContain("[[Coffee Guide]]");
  });

  it("proposes a MOC without duplicate H1 heading when 3+ orphan notes share a tag", () => {
    const notes: VaultNoteSnapshot[] = [
      { path: "Pasta.md", content: "#recipes Tomato basil garlic sauce.", mtimeMs: nowMs },
      { path: "Risotto.md", content: "#recipes Arborio rice broth parmesan.", mtimeMs: nowMs },
      { path: "Tiramisu.md", content: "#recipes Mascarpone espresso ladyfingers.", mtimeMs: nowMs },
    ];

    const proposals = buildOrphanProposals(notes);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].type).toBe("create-moc");
    expect(proposals[0].targetPath).toBe("Recipes MOC.md");
    expect(proposals[0].operation.content).not.toMatch(/^# Recipes MOC/m);
    expect(proposals[0].operation.content).toContain("[[Pasta]]");
    expect(proposals[0].operation.content).toContain("[[Risotto]]");
    expect(proposals[0].operation.content).toContain("[[Tiramisu]]");
  });
});
