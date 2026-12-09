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
});
