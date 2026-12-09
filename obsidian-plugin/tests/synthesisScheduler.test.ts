import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AgyBridge } from "../src/bridge/agyBridge";
import { EventJournal } from "../src/memory/eventJournal";
import { ProposalStore } from "../src/memory/proposalStore";
import { VaultMemoryManager } from "../src/memory/vaultBootstrap";
import { SynthesisScheduler } from "../src/scheduler/synthesisScheduler";
import { DEFAULT_SETTINGS, type SynthesisResult } from "../src/types";

describe("SynthesisScheduler", () => {
  it("dry-run returns previewed proposals without queueing, writing memory, creating _gravity, or advancing cursor", async () => {
    const vaultRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-dryrun-"));
    const settings = { ...DEFAULT_SETTINGS, dryRun: false };
    const memory = new VaultMemoryManager(vaultRoot, "gravity-agent", () => settings);
    const journal = new EventJournal(memory.getStateDir(), () => settings.ignoredFolders, 0);
    const proposals = new ProposalStore(memory.getStateDir(), async (r) => {
      await memory.recordFeedback(r);
    });

    journal.record("create", "Idea.md");

    const mockResult: SynthesisResult = {
      summary: "Found 1 link opportunity.",
      vaultShapeInsight: "Flat link-first vault.",
      digestMarkdown: "# Digest\n- Idea.md added.",
      memoryUpdates: [
        {
          action: "accept",
          section: "active_focus",
          text: "Exploring ideas",
          origin: "vault_note",
        },
      ],
      proposals: [
        {
          id: "dry-p1",
          type: "add-links",
          title: "Link Idea to Index",
          rationale: "Connect related note",
          confidence: 0.9,
          targetPath: "Idea.md",
          operation: { kind: "append", content: "- [[Index]]" },
        },
      ],
    };

    const bridge = {
      runStructuredJob: vi.fn().mockResolvedValue(mockResult),
    } as unknown as AgyBridge;

    const scheduler = new SynthesisScheduler({
      vaultRoot,
      bridge,
      journal,
      memory,
      proposals,
      getSettings: () => settings,
      listVaultMarkdownPaths: () => ["Idea.md", "Index.md"],
    });

    // Run via explicit option
    const dryRes = await scheduler.runSynthesis(true, undefined, { dryRun: true });
    expect(dryRes?.dryRun).toBe(true);
    expect(dryRes?.proposals).toHaveLength(1);

    // Verify zero side effects
    expect(proposals.listPending()).toHaveLength(0);
    expect(memory.hasBrainFile()).toBe(false);
    expect(fs.existsSync(path.join(vaultRoot, "_gravity"))).toBe(false);
    expect(memory.readVaultShapeInsight()).toBeNull();
    expect(journal.readUnprocessedEvents().events).toHaveLength(1);

    // Run via settings.dryRun = true
    settings.dryRun = true;
    const dryResFromSetting = await scheduler.runSynthesis(true);
    expect(dryResFromSetting?.dryRun).toBe(true);
    expect(proposals.listPending()).toHaveLength(0);
    expect(fs.existsSync(path.join(vaultRoot, "_gravity"))).toBe(false);
  });

  it("feeds rolling approval stats into synthesis prompt and suppresses low-approval proposal types", async () => {
    const vaultRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-suppress-"));
    const settings = { ...DEFAULT_SETTINGS };
    const memory = new VaultMemoryManager(vaultRoot, "gravity-agent", () => settings);
    const journal = new EventJournal(memory.getStateDir(), () => settings.ignoredFolders, 0);
    const proposals = new ProposalStore(memory.getStateDir(), async (r) => {
      await memory.recordFeedback(r);
    });

    // Seed 5 rejections for update-frontmatter -> 0% approval -> suppressed
    const nowIso = new Date().toISOString();
    for (let i = 0; i < 5; i++) {
      await memory.recordFeedback({
        ts: nowIso,
        proposalId: `rej-${i}`,
        proposalType: "update-frontmatter",
        targetPath: `Note${i}.md`,
        title: "Add tags",
        outcome: "rejected",
        reason: "No auto tags",
      });
    }

    const mockResult: SynthesisResult = {
      summary: "Checked vault.",
      vaultShapeInsight: "Flat vault.",
      digestMarkdown: "# Digest",
      memoryUpdates: [],
      proposals: [
        {
          id: "suppressed-1",
          type: "update-frontmatter",
          title: "Add tags to Note",
          rationale: "Frontmatter",
          confidence: 0.9,
          targetPath: "Note.md",
          operation: { kind: "frontmatter", frontmatterPatch: { tags: ["x"] } },
        },
        {
          id: "kept-1",
          type: "add-links",
          title: "Link Note to Index",
          rationale: "Related",
          confidence: 0.88,
          targetPath: "Note.md",
          operation: { kind: "append", content: "- [[Index]]" },
        },
      ],
    };

    const runStructuredJob = vi.fn().mockResolvedValue(mockResult);
    const bridge = { runStructuredJob } as unknown as AgyBridge;

    const scheduler = new SynthesisScheduler({
      vaultRoot,
      bridge,
      journal,
      memory,
      proposals,
      getSettings: () => settings,
      listVaultMarkdownPaths: () => ["Note.md", "Index.md"],
    });

    const result = await scheduler.runSynthesis(true);
    expect(runStructuredJob).toHaveBeenCalledTimes(1);
    const sentPrompt = runStructuredJob.mock.calls[0][0] as string;
    expect(sentPrompt).toContain("SUPPRESS `update-frontmatter`");

    expect(result?.proposals.map((p) => p.id)).toEqual(["kept-1"]);
    expect(result?.suppressedProposals).toHaveLength(1);
    expect(result?.suppressedProposals?.[0].type).toBe("update-frontmatter");
    expect(proposals.listPending().map((p) => p.id)).toEqual(["kept-1"]);
  });

  it("buildSynthesisPayload previews the exact prompt and metadata without advancing cursor or invoking bridge", async () => {
    const vaultRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-payload-"));
    const settings = { ...DEFAULT_SETTINGS };
    const memory = new VaultMemoryManager(vaultRoot, "gravity-agent", () => settings);
    const journal = new EventJournal(memory.getStateDir(), () => settings.ignoredFolders, 0);
    const proposals = new ProposalStore(memory.getStateDir(), async () => {});

    journal.record("create", "Alpha.md");
    const runStructuredJob = vi.fn().mockResolvedValue({
      summary: "Settled",
      vaultShapeInsight: "Flat",
      digestMarkdown: "",
      memoryUpdates: [],
      proposals: [],
    });

    const scheduler = new SynthesisScheduler({
      vaultRoot,
      bridge: { runStructuredJob } as unknown as AgyBridge,
      journal,
      memory,
      proposals,
      getSettings: () => settings,
      listVaultMarkdownPaths: () => ["Alpha.md", "Beta.md"],
      countExcludedMarkdownPaths: () => 2,
    });

    const preview = scheduler.buildSynthesisPayload();
    expect(preview.notesIncluded).toEqual(["Alpha.md", "Beta.md"]);
    expect(preview.excludedNoteCount).toBe(2);
    expect(preview.eventsIncluded).toHaveLength(1);
    expect(preview.estimatedChars).toBe(preview.promptText.length);
    expect(preview.estimatedTokens).toBeGreaterThan(0);
    expect(runStructuredJob).not.toHaveBeenCalled();

    // Cursor was not advanced by preview
    expect(journal.readUnprocessedEvents().events).toHaveLength(1);

    // Exact prompt matches what runSynthesis actually sends
    await scheduler.runSynthesis(true);
    expect(runStructuredJob.mock.calls[0][0]).toBe(preview.promptText);
  });
});
