import { describe, expect, it, vi } from "vitest";
import {
  shouldEscalateToModel,
  suggestLinksLocally,
  suggestLinksWithFallback,
} from "../src/memory/contextualSuggester";
import type { VaultNoteSnapshot } from "../src/memory/vaultAnalyzer";

describe("contextualSuggester", () => {
  const nowMs = Date.parse("2026-12-09T12:00:00Z");

  it("finds local link suggestions via title mention, tags, and shared topics without calling the model", async () => {
    const active: VaultNoteSnapshot = {
      path: "Morning Brew.md",
      content: "Dialing in Espresso this morning with #coffee beans and fine grind extraction.",
      mtimeMs: nowMs,
    };
    const allNotes: VaultNoteSnapshot[] = [
      active,
      {
        path: "Espresso.md",
        content: "#coffee Fine grind extraction pressure temperature guide.",
        mtimeMs: nowMs,
      },
      {
        path: "Already Linked.md",
        content: "#coffee Espresso notes.",
        mtimeMs: nowMs,
      },
      {
        path: "Tax Return.md",
        content: "Annual accounting filings and receipts.",
        mtimeMs: nowMs,
      },
    ];
    active.content += "\nSee [[Already Linked]].";

    const local = suggestLinksLocally(active, allNotes);
    expect(local.map((s) => s.targetPath)).toEqual(["Espresso.md"]);
    expect(local[0].source).toBe("local");
    expect(local[0].reason).toContain('Mentions "Espresso"');

    // Because local pass found a match, model fallback must NOT be called
    const callModel = vi.fn();
    const res = await suggestLinksWithFallback({
      activeNote: active,
      allNotes,
      allowModelFallback: true,
      callModel,
    });
    expect(callModel).not.toHaveBeenCalled();
    expect(res[0].targetPath).toBe("Espresso.md");
  });

  it("calls the model only when local pass yields no matches on a substantive note", async () => {
    const active: VaultNoteSnapshot = {
      path: "New Essay.md",
      content:
        "Reflections on creative momentum, deliberate practice, and how small compounding habits transform long-term mastery over several years of steady focused writing and reflection.",
      mtimeMs: nowMs,
    };
    const allNotes: VaultNoteSnapshot[] = [
      active,
      {
        path: "Atomic Habits.md",
        content: "Book summary on behavioral loops and cues.",
        mtimeMs: nowMs,
      },
    ];

    expect(shouldEscalateToModel(active, [], allNotes.length)).toBe(true);

    const callModel = vi.fn().mockResolvedValue({
      suggestions: [
        { targetPath: "Atomic Habits.md", reason: "Both explore compounding habit loops." },
        { targetPath: "Nonexistent.md", reason: "Should be filtered out." },
      ],
    });

    const res = await suggestLinksWithFallback({
      activeNote: active,
      allNotes,
      allowModelFallback: true,
      callModel,
    });

    expect(callModel).toHaveBeenCalledTimes(1);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({
      targetPath: "Atomic Habits.md",
      source: "model",
    });
  });
});
