import { describe, expect, it } from "vitest";
import {
  buildDuplicateProposals,
  buildOrphanProposals,
  buildStaleNoteProposals,
  findNearDuplicatePairs,
  findOrphanNotes,
  findStaleLinkedNotes,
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

describe("vaultAnalyzer — duplicate and near-duplicate notes", () => {
  const nowMs = Date.parse("2026-12-09T12:00:00Z");

  it("proposes manual merge-review for high-overlap duplicates and never auto-merges or deletes", () => {
    const notes: VaultNoteSnapshot[] = [
      {
        path: "Espresso Recipe.md",
        content: "Use 18g finely ground medium roast coffee beans, 93C water, 9 bar pressure, 36g yield in 28 seconds.",
        mtimeMs: nowMs,
      },
      {
        path: "Espresso Recipe Copy.md",
        content: "Use 18g finely ground medium roast coffee beans, 93C water, 9 bar pressure, 36g yield in 29 seconds.",
        mtimeMs: nowMs - 1000,
      },
    ];

    const pairs = findNearDuplicatePairs(notes);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].recommendation).toBe("merge-review");

    const proposals = buildDuplicateProposals(notes);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].type).toBe("merge-or-link-duplicate");
    expect(proposals[0].operation.kind).toBe("append");
    expect(proposals[0].rationale).toContain("never auto-merges");
    expect(proposals[0].operation.content).toContain("[[Espresso Recipe Copy]]");
  });

  it("proposes cross-linking for moderate near-duplicates unless already linked", () => {
    const notes: VaultNoteSnapshot[] = [
      {
        path: "React State Guide.md",
        content: "Managing React component state hooks reducers context performance memoization.",
        mtimeMs: nowMs,
      },
      {
        path: "Frontend State Notes.md",
        content: "React component state hooks reducers context patterns architecture testing.",
        mtimeMs: nowMs - 500,
      },
    ];

    const proposals = buildDuplicateProposals(notes);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].operation.content).toContain("[[Frontend State Notes]]");

    // Once linked, moderate cross-link pair is no longer proposed
    notes[0].content += "\nSee [[Frontend State Notes]].";
    expect(buildDuplicateProposals(notes)).toHaveLength(0);
  });
});

describe("vaultAnalyzer — stale linked notes", () => {
  const nowMs = Date.parse("2026-12-09T12:00:00Z");
  const daysAgo = (d: number) => nowMs - d * 86_400_000;

  it("surfaces old untouched notes linked from active notes while ignoring unlinked old notes", () => {
    const notes: VaultNoteSnapshot[] = [
      {
        path: "API Architecture.md",
        content: "Old spec from last year.",
        mtimeMs: daysAgo(150),
      },
      {
        path: "Forgotten Draft.md",
        content: "Old unlinked note nobody references.",
        mtimeMs: daysAgo(200),
      },
      {
        path: "Fresh Reference.md",
        content: "Updated last week.",
        mtimeMs: daysAgo(5),
      },
      {
        path: "Current Sprint.md",
        content: "Working on [[API Architecture]] and [[Fresh Reference]].",
        mtimeMs: daysAgo(2),
      },
    ];

    const stale = findStaleLinkedNotes(notes, { staleDays: 90, activeDays: 14, nowMs });
    expect(stale).toHaveLength(1);
    expect(stale[0]).toEqual({
      path: "API Architecture.md",
      daysUntouched: 150,
      linkingActiveNotes: ["Current Sprint.md"],
    });

    const proposals = buildStaleNoteProposals(notes, { staleDays: 90, activeDays: 14, nowMs });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      type: "review-stale",
      targetPath: "API Architecture.md",
      operation: { kind: "append" },
    });
    expect(proposals[0].operation.content).toContain("150 days");
    expect(proposals[0].operation.content).toContain("[[Current Sprint]]");
  });
});
