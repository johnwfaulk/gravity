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
    deleteNote: async (p) => {
      files.delete(p);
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

  it("reverts applied append, create, frontmatter, and move proposals and logs distinct reverted feedback", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-undo-"));
    const feedbacks: FeedbackRecord[] = [];
    const store = new ProposalStore(tmp, async (r) => {
      feedbacks.push(r);
    });

    const { adapter, files } = createInMemoryAdapter({
      "Note.md": "Initial text",
      "Meta.md": "---\ntags: [a]\n---\nBody",
      "Loose.md": "Move me",
      "Loose.png": "binary-img",
    });

    store.addProposals([
      {
        id: "u-append",
        type: "add-links",
        title: "Append link",
        rationale: "Connect",
        confidence: 0.9,
        targetPath: "Note.md",
        operation: { kind: "append", content: "- [[Other]]" },
      },
      {
        id: "u-create",
        type: "create-moc",
        title: "Create MOC",
        rationale: "Hub",
        confidence: 0.9,
        targetPath: "Topics/Hub.md",
        operation: { kind: "create", content: "- [[Note]]" },
      },
      {
        id: "u-fm",
        type: "update-frontmatter",
        title: "Add status",
        rationale: "Track",
        confidence: 0.85,
        targetPath: "Meta.md",
        operation: { kind: "frontmatter", frontmatterPatch: { status: "active" } },
      },
      {
        id: "u-move",
        type: "create-folder-and-move",
        title: "Move Loose",
        rationale: "Cluster",
        confidence: 0.9,
        targetPath: "Loose.md",
        operation: { kind: "move", destinationPath: "Archive/Loose.md" },
      },
    ]);

    // 1. Append + Undo
    await store.applyProposal("u-append", adapter);
    expect(files.get("Note.md")).toContain("[[Other]]");
    const revertedAppend = await store.revertProposal("u-append", adapter);
    expect(revertedAppend.status).toBe("reverted");
    expect(files.get("Note.md")).toBe("Initial text");

    // 2. Create + Undo
    await store.applyProposal("u-create", adapter);
    expect(files.has("Topics/Hub.md")).toBe(true);
    await store.revertProposal("u-create", adapter);
    expect(files.has("Topics/Hub.md")).toBe(false);

    // 3. Frontmatter + Undo (simulate patch modifying file)
    const fmAdapter: VaultFileAdapter = {
      ...adapter,
      patchFrontmatter: async (p) => {
        files.set(p, "---\ntags: [a]\nstatus: active\n---\nBody");
      },
    };
    await store.applyProposal("u-fm", fmAdapter);
    expect(files.get("Meta.md")).toContain("status: active");
    await store.revertProposal("u-fm", fmAdapter);
    expect(files.get("Meta.md")).toBe("---\ntags: [a]\n---\nBody");

    // 4. Move (with attachment) + Undo
    await store.applyProposal("u-move", adapter, undefined, {
      attachmentMoves: [{ from: "Loose.png", to: "Archive/Loose.png" }],
    });
    expect(files.has("Archive/Loose.md")).toBe(true);
    expect(files.has("Archive/Loose.png")).toBe(true);
    expect(files.has("Loose.md")).toBe(false);
    await store.revertProposal("u-move", adapter);
    expect(files.get("Loose.md")).toBe("Move me");
    expect(files.get("Loose.png")).toBe("binary-img");
    expect(files.has("Archive/Loose.md")).toBe(false);
    expect(files.has("Archive/Loose.png")).toBe(false);

    // Verify distinct `reverted` outcomes in feedback
    const revertedFeedback = feedbacks.filter((f) => f.outcome === "reverted");
    expect(revertedFeedback).toHaveLength(4);
    expect(feedbacks.filter((f) => f.outcome === "rejected")).toHaveLength(0);
  });

  it("ranks pending proposals by estimated value, caps to top N, and expires stale proposals", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-prop-rank-"));
    const store = new ProposalStore(tmp, async () => {});

    // Add 12 proposals with varying confidences
    const items = Array.from({ length: 12 }, (_, i) => ({
      id: `p-${i}`,
      type: (i === 11 ? "update-frontmatter" : "add-links") as "update-frontmatter" | "add-links",
      title: `Proposal ${i}`,
      rationale: "Test",
      confidence: 0.75 + i * 0.02,
      targetPath: `Note-${i}.md`,
      operation: { kind: "append" as const, content: "- [[Index]]" },
    }));
    store.addProposals(items);

    const stats = [
      {
        type: "update-frontmatter" as const,
        approved: 1,
        edited: 0,
        rejected: 4,
        reverted: 0,
        total: 5,
        approvalRate: 0.2,
        status: "suppressed" as const,
        reason: "Low approval",
      },
      {
        type: "add-links" as const,
        approved: 5,
        edited: 0,
        rejected: 0,
        reverted: 0,
        total: 5,
        approvalRate: 1.0,
        status: "healthy" as const,
      },
    ];

    const ranked = store.listPendingRanked({ stats, limit: 10 });
    expect(ranked.totalPending).toBe(12);
    expect(ranked.visible).toHaveLength(10);
    expect(ranked.overflowCount).toBe(2);
    // p-10 (healthy add-links, 0.95) should rank #1 while p-11 (suppressed update-frontmatter) drops into overflow
    expect(ranked.visible[0].id).toBe("p-10");
    expect(ranked.visible.some((p) => p.id === "p-11")).toBe(false);

    // Expire proposals after 14 days
    const future = new Date(Date.now() + 15 * 86_400_000);
    const expired = store.expireStaleProposals(14, future);
    expect(expired).toHaveLength(12);
    expect(store.listPending()).toHaveLength(0);
    expect(store.listAll().every((p) => p.status === "expired")).toBe(true);
  });
});
