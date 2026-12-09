import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProposalStore, type VaultFileAdapter } from "../src/memory/proposalStore";
import type { FeedbackRecord } from "../src/types";

function createInMemoryAdapter(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const folders = new Set<string>();
  const frontmatters = new Map<string, Record<string, unknown>>();

  const adapter: VaultFileAdapter = {
    readNote: async (p) => files.get(p) ?? null,
    writeNote: async (p, c) => {
      files.set(p, c);
    },
    createNote: async (p, c) => {
      files.set(p, c);
    },
    ensureFolder: async (f) => {
      folders.add(f);
    },
    moveNote: async (from, to) => {
      const content = files.get(from);
      if (content === undefined) throw new Error("missing");
      files.delete(from);
      files.set(to, content);
    },
    patchFrontmatter: async (p, patch) => {
      frontmatters.set(p, { ...(frontmatters.get(p) ?? {}), ...patch });
    },
  };

  return { adapter, files, folders, frontmatters };
}

describe("ProposalStore", () => {
  it("applies move proposals by creating destination folder and recording approved feedback", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-"));
    const feedbacks: FeedbackRecord[] = [];
    const store = new ProposalStore(tmp, async (r) => {
      feedbacks.push(r);
    });

    const { adapter, files, folders } = createInMemoryAdapter({
      "Recipe 1.md": "# Pasta",
    });

    store.addProposals([
      {
        id: "p1",
        type: "create-folder-and-move",
        title: "Group recipes into Recipes/",
        rationale: "4 recipe notes detected at vault root.",
        confidence: 0.9,
        targetPath: "Recipe 1.md",
        operation: { kind: "move", destinationPath: "Recipes/Recipe 1.md" },
      },
    ]);

    const applied = await store.applyProposal("p1", adapter);
    expect(applied.status).toBe("approved");
    expect(folders.has("Recipes")).toBe(true);
    expect(files.has("Recipe 1.md")).toBe(false);
    expect(files.get("Recipes/Recipe 1.md")).toBe("# Pasta");
    expect(feedbacks[0].outcome).toBe("approved");
  });

  it("captures PRELUDE-style edited feedback when user edits a proposal before approving", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-"));
    const feedbacks: FeedbackRecord[] = [];
    const store = new ProposalStore(tmp, async (r) => {
      feedbacks.push(r);
    });

    const { adapter, files } = createInMemoryAdapter({
      "Note.md": "Body",
    });

    store.addProposals([
      {
        id: "p2",
        type: "add-links",
        title: "Add related links",
        rationale: "Connect related ideas",
        confidence: 0.85,
        targetPath: "Note.md",
        operation: { kind: "append", content: "## Related\n- [[A]]\n- [[B]]" },
      },
    ]);

    const applied = await store.applyProposal("p2", adapter, "See also: [[A]]");
    expect(applied.status).toBe("edited");
    expect(files.get("Note.md")).toContain("See also: [[A]]");
    expect(feedbacks[0].outcome).toBe("edited");
    expect(feedbacks[0].proposedSnippet).toContain("## Related");
    expect(feedbacks[0].appliedSnippet).toBe("See also: [[A]]");
  });

  it("rejects stale replace proposals safely and records rejection reasons", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-"));
    const feedbacks: FeedbackRecord[] = [];
    const store = new ProposalStore(tmp, async (r) => {
      feedbacks.push(r);
    });

    const { adapter } = createInMemoryAdapter({ "Doc.md": "Updated text" });
    store.addProposals([
      {
        id: "p3",
        type: "replace-text",
        title: "Fix link",
        rationale: "Typo",
        confidence: 0.8,
        targetPath: "Doc.md",
        operation: { kind: "replace", search: "Old text", content: "New text" },
      },
    ]);

    await expect(store.applyProposal("p3", adapter)).rejects.toThrow(/Stale proposal/);
    const rejected = await store.rejectProposal("p3", "Prefer keeping original wording");
    expect(rejected.status).toBe("rejected");
    expect(feedbacks[0].reason).toBe("Prefer keeping original wording");
  });

  it("semantically deduplicates differently titled pending moves to the same destination", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-dedup-"));
    const store = new ProposalStore(tmp, async () => {});

    const first = store.addProposals([
      {
        id: "m1",
        type: "create-folder-and-move",
        title: "Move Note into Coffee/",
        rationale: "Cluster",
        confidence: 0.9,
        targetPath: "Note.md",
        operation: { kind: "move", destinationPath: "Coffee/Note.md" },
      },
    ]);
    const second = store.addProposals([
      {
        id: "m2",
        type: "create-folder-and-move",
        title: "Organize Note inside Coffee folder",
        rationale: "Same move worded differently",
        confidence: 0.9,
        targetPath: "Note.md",
        operation: { kind: "move", destinationPath: "Coffee/Note.md" },
      },
    ]);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
    expect(store.listPending()).toHaveLength(1);
  });

  it("applies create-template proposals by creating Templates/ folder and template note", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-tpl-"));
    const feedbacks: FeedbackRecord[] = [];
    const store = new ProposalStore(tmp, async (r) => {
      feedbacks.push(r);
    });
    const { adapter, files, folders } = createInMemoryAdapter();

    store.addProposals([
      {
        id: "tpl-1",
        type: "create-template",
        title: "Create Book Distillation template",
        rationale: "3 book notes share the same distillation pattern.",
        confidence: 0.9,
        targetPath: "Templates/Book Note.md",
        operation: {
          kind: "create",
          content: "---\ntype: book-note\ncreated: {{date}}\n---\n\n## Key Takeaways\n-\n\n## Related\n- [[Reading List 2026]]\n",
        },
      },
    ]);

    const applied = await store.applyProposal("tpl-1", adapter);
    expect(applied.status).toBe("approved");
    expect(folders.has("Templates")).toBe(true);
    expect(files.get("Templates/Book Note.md")).toContain("{{date}}");
    expect(feedbacks[0].proposalType).toBe("create-template");
  });

  it("snapshots affected notes in stateDir/snapshots/<id>.json before applying mutations", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-snap-"));
    const store = new ProposalStore(tmp, async () => {});

    let snapshotExistedDuringWrite = false;
    const files = new Map<string, string>([["Journal.md", "Original body"]]);
    const adapter: VaultFileAdapter = {
      readNote: async (p) => files.get(p) ?? null,
      writeNote: async (p, c) => {
        snapshotExistedDuringWrite = store.hasSnapshot("snap-1");
        files.set(p, c);
      },
      createNote: async (p, c) => {
        files.set(p, c);
      },
      ensureFolder: async () => {},
      moveNote: async (from, to) => {
        const content = files.get(from);
        if (content === undefined) throw new Error("missing");
        files.delete(from);
        files.set(to, content);
      },
      patchFrontmatter: async () => {},
    };

    store.addProposals([
      {
        id: "snap-1",
        type: "append-section",
        title: "Add summary",
        rationale: "Helpful footer",
        confidence: 0.9,
        targetPath: "Journal.md",
        operation: { kind: "append", content: "## Summary\nDone." },
      },
    ]);

    await store.applyProposal("snap-1", adapter);
    expect(snapshotExistedDuringWrite).toBe(true);

    const snap = store.getSnapshot("snap-1");
    expect(snap).not.toBeNull();
    expect(snap?.operationKind).toBe("append");
    expect(snap?.entries).toEqual([
      { path: "Journal.md", existed: true, content: "Original body" },
    ]);
  });
});
