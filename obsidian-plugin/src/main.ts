import { FileSystemAdapter, Notice, Plugin, TFile } from "obsidian";
import { AgyBridge } from "./bridge/agyBridge";
import {
  CONTEXTUAL_LINKS_JSON_SCHEMA,
  suggestLinksWithFallback,
  type ContextualLinkSuggestion,
} from "./memory/contextualSuggester";
import { EventJournal } from "./memory/eventJournal";
import { computeMoveImpact, type MoveImpactReport } from "./memory/moveImpact";
import { evaluateNoteExclusion, type ExclusionDecision } from "./memory/privacyFilter";
import { ProposalStore, type VaultFileAdapter } from "./memory/proposalStore";
import {
  buildDuplicateProposals,
  buildOrphanProposals,
  buildStaleNoteProposals,
  type VaultNoteSnapshot,
} from "./memory/vaultAnalyzer";
import { VaultMemoryManager } from "./memory/vaultBootstrap";
import { SynthesisScheduler } from "./scheduler/synthesisScheduler";
import { GravitySettingTab } from "./settings";
import { DEFAULT_SETTINGS, type GravitySettings, type Proposal } from "./types";
import { GRAVITY_VIEW_TYPE, GravityView } from "./ui/gravityView";
import { DryRunResultModal, PayloadPreviewModal, TeachGravityModal } from "./ui/modals";

export default class GravityPlugin extends Plugin {
  settings: GravitySettings = DEFAULT_SETTINGS;
  bridge!: AgyBridge;
  memory!: VaultMemoryManager;
  journal!: EventJournal;
  proposals!: ProposalStore;
  scheduler!: SynthesisScheduler;
  private contextualEditTimer: ReturnType<typeof setTimeout> | null = null;
  private contextualModelCache = new Map<string, ContextualLinkSuggestion[]>();

  async onload(): Promise<void> {
    await this.loadSettings();

    const vaultRoot = this.getVaultBasePath();
    if (!vaultRoot) {
      new Notice("Gravity Agent requires a local desktop Obsidian vault.");
      return;
    }

    this.bridge = new AgyBridge(() => this.settings);
    this.memory = new VaultMemoryManager(vaultRoot, this.manifest.id, () => this.settings);
    this.journal = new EventJournal(
      this.memory.getStateDir(),
      () => this.settings.ignoredFolders,
      1500,
      {
        isExtraExcluded: (vaultPath) => this.isNoteExcluded(vaultPath).excluded,
      }
    );
    this.proposals = new ProposalStore(this.memory.getStateDir(), async (record) => {
      await this.memory.recordFeedback(record);
    });
    this.proposals.expireStaleProposals(this.settings.proposalExpiryDays);
    this.scheduler = new SynthesisScheduler({
      vaultRoot,
      bridge: this.bridge,
      journal: this.journal,
      memory: this.memory,
      proposals: this.proposals,
      getSettings: () => this.settings,
      listVaultMarkdownPaths: () =>
        this.app.vault
          .getMarkdownFiles()
          .filter((f) => !this.isNoteExcluded(f).excluded)
          .map((f) => f.path),
      listVaultNoteSnapshots: () => this.readIncludedVaultSnapshots(),
      countExcludedMarkdownPaths: () =>
        this.app.vault
          .getMarkdownFiles()
          .filter((f) => this.isNoteExcluded(f).excluded).length,
      onStatusChange: (status) => {
        for (const leaf of this.app.workspace.getLeavesOfType(GRAVITY_VIEW_TYPE)) {
          const view = leaf.view;
          if (view instanceof GravityView) {
            view.setStatusText(status);
            if (!status) view.refreshAll();
          }
        }
      },
    });

    this.registerView(GRAVITY_VIEW_TYPE, (leaf) => new GravityView(leaf, this));

    this.addRibbonIcon("sparkles", "Open Gravity Agent", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "gravity-open-sidebar",
      name: "Open Gravity Sidebar",
      callback: () => void this.activateView(),
    });

    this.addCommand({
      id: "gravity-run-synthesis",
      name: "Synthesize Recent Notes",
      callback: () => void this.runSynthesisWithNotice(),
    });

    this.addCommand({
      id: "gravity-dry-run-synthesis",
      name: "Dry-Run Synthesis (Preview Without Queueing)",
      callback: () => void this.runSynthesisWithNotice(undefined, { dryRun: true }),
    });

    this.addCommand({
      id: "gravity-preview-payload",
      name: "Preview Next Synthesis Payload",
      callback: () => this.openPayloadPreviewModal(),
    });

    this.addCommand({
      id: "gravity-propose-links-templates",
      name: "Propose Links, Backlinks & Templates",
      callback: () =>
        void this.runSynthesisWithNotice(
          "Focus specifically on proposing reusable Obsidian templates (create-template under Templates/) for recurring note patterns and weaving high-value inline [[wikilinks]] and reciprocal backlinks (## Related or inline links) across related notes."
        ),
    });

    this.addCommand({
      id: "gravity-run-evolution",
      name: "Evolve Memory & Playbooks",
      callback: () => void this.runEvolutionWithNotice(),
    });

    this.addCommand({
      id: "gravity-open-proposals",
      name: "Review Pending Proposals",
      callback: async () => {
        const view = await this.activateView();
        view?.switchTab("proposals");
      },
    });

    this.addCommand({
      id: "gravity-teach",
      name: "Teach Gravity",
      editorCallback: (editor, ctx) => {
        const selection = editor.getSelection();
        this.openTeachGravityModal(selection, ctx.file?.path);
      },
    });

    this.addCommand({
      id: "gravity-find-orphans",
      name: "Find Orphan Notes & Propose Links",
      callback: () => void this.runLocalAuditCommand("orphans"),
    });

    this.addCommand({
      id: "gravity-find-duplicates",
      name: "Find Duplicate or Near-Duplicate Notes",
      callback: () => void this.runLocalAuditCommand("duplicates"),
    });

    this.addCommand({
      id: "gravity-find-stale",
      name: "Find Stale Notes Linked from Active Notes",
      callback: () => void this.runLocalAuditCommand("stale"),
    });

    this.addSettingTab(new GravitySettingTab(this.app, this));

    // Observe vault changes quietly (zero folders created on startup)
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.journal.record("create", file.path);
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.journal.record("modify", file.path);
          const active = this.app.workspace.getActiveFile();
          if (active && active.path === file.path && this.settings.contextualSuggestions) {
            this.scheduleContextualRefresh(file);
          }
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile && file.extension === "md") {
          this.journal.record("rename", file.path, oldPath);
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.journal.record("delete", file.path);
        }
      })
    );

    this.scheduler.start();
  }

  onunload(): void {
    if (this.contextualEditTimer) {
      clearTimeout(this.contextualEditTimer);
      this.contextualEditTimer = null;
    }
    this.scheduler?.stop();
    this.journal?.dispose();
  }

  getVaultBasePath(): string | null {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      return adapter.getBasePath();
    }
    return null;
  }

  getCachedTagsForFile(file: TFile): string[] {
    const cache = this.app.metadataCache.getFileCache(file);
    const tags: string[] = [];
    if (cache?.tags) {
      for (const t of cache.tags) {
        if (t.tag) tags.push(t.tag);
      }
    }
    const fmTags = cache?.frontmatter?.tags ?? cache?.frontmatter?.tag;
    if (Array.isArray(fmTags)) {
      for (const t of fmTags) {
        if (typeof t === "string") tags.push(t);
      }
    } else if (typeof fmTags === "string") {
      for (const t of fmTags.split(/[,\s]+/)) {
        if (t.trim()) tags.push(t.trim());
      }
    }
    return tags;
  }

  isNoteExcluded(fileOrPath: TFile | string): ExclusionDecision {
    const file =
      typeof fileOrPath === "string"
        ? this.app.vault.getAbstractFileByPath(fileOrPath)
        : fileOrPath;
    const vaultPath = typeof fileOrPath === "string" ? fileOrPath : fileOrPath.path;
    const tags = file instanceof TFile ? this.getCachedTagsForFile(file) : [];
    return evaluateNoteExclusion({
      path: vaultPath,
      tags,
      ignoredFolders: this.settings.ignoredFolders,
      ignoredTags: this.settings.ignoredTags ?? [],
    });
  }

  async activateView(): Promise<GravityView | null> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(GRAVITY_VIEW_TYPE)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf) return null;
      await rightLeaf.setViewState({ type: GRAVITY_VIEW_TYPE, active: true });
      leaf = rightLeaf;
    }
    workspace.revealLeaf(leaf);
    return leaf.view instanceof GravityView ? leaf.view : null;
  }

  private scheduleContextualRefresh(file: TFile): void {
    if (this.contextualEditTimer) {
      clearTimeout(this.contextualEditTimer);
    }
    this.contextualEditTimer = setTimeout(() => {
      this.contextualEditTimer = null;
      for (const leaf of this.app.workspace.getLeavesOfType(GRAVITY_VIEW_TYPE)) {
        if (leaf.view instanceof GravityView) {
          void leaf.view.refreshContextualSuggestions(file);
        }
      }
    }, 2500);
  }

  async getContextualSuggestionsForFile(
    file: TFile
  ): Promise<{ excludedReason?: string; suggestions: ContextualLinkSuggestion[] }> {
    const exclusion = this.isNoteExcluded(file);
    if (exclusion.excluded) {
      return { excludedReason: exclusion.reason, suggestions: [] };
    }
    const snapshots = await this.readIncludedVaultSnapshots();
    const activeSnapshot = snapshots.find((s) => s.path === file.path);
    if (!activeSnapshot) return { suggestions: [] };

    const cacheKey = `${file.path}:${file.stat.mtime}:${activeSnapshot.content.length}`;
    const cached = this.contextualModelCache.get(cacheKey);
    if (cached) return { suggestions: cached };

    const vaultRoot = this.getVaultBasePath();
    const suggestions = await suggestLinksWithFallback({
      activeNote: activeSnapshot,
      allNotes: snapshots,
      allowModelFallback: Boolean(this.settings.contextualModelFallback && vaultRoot),
      callModel: vaultRoot
        ? async (prompt) => {
            const wrapped = await this.bridge.runStructuredJobWithUsage<{
              suggestions: Array<{ targetPath: string; reason: string }>;
            }>(prompt, {
              cwd: vaultRoot,
              jsonSchema: CONTEXTUAL_LINKS_JSON_SCHEMA,
              timeoutMs: 45_000,
            });
            if (wrapped.usage) {
              this.memory.recordRunUsage({
                ts: new Date().toISOString(),
                kind: "contextual",
                promptChars: prompt.length,
                responseChars: JSON.stringify(wrapped.data).length,
                ...wrapped.usage,
              });
            }
            return wrapped.data;
          }
        : undefined,
    });

    this.contextualModelCache.set(cacheKey, suggestions);
    return { suggestions };
  }

  queueContextualLinkProposal(sourcePath: string, suggestion: ContextualLinkSuggestion): void {
    this.proposals.addProposals([
      {
        id: `ctx-link-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: "add-links",
        title: `Link [[${suggestion.title}]] in ${sourcePath}`,
        rationale: `Contextual suggestion (${suggestion.source}): ${suggestion.reason}`,
        confidence: Math.max(0.75, suggestion.score),
        targetPath: sourcePath,
        operation: {
          kind: "append",
          content: `## Related\n- [[${suggestion.title}]]`,
        },
      },
    ]);
    new Notice(`Queued link proposal for [[${suggestion.title}]] (review in Proposals tab).`);
  }

  async readIncludedVaultSnapshots(limit = 300): Promise<VaultNoteSnapshot[]> {
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => !this.isNoteExcluded(f).excluded)
      .slice(0, limit);
    return Promise.all(
      files.map(async (f) => ({
        path: f.path,
        content: await this.app.vault.cachedRead(f),
        mtimeMs: f.stat.mtime,
        tags: this.getCachedTagsForFile(f),
      }))
    );
  }

  async runLocalAuditCommand(kind: "orphans" | "duplicates" | "stale"): Promise<void> {
    const snapshots = await this.readIncludedVaultSnapshots();
    const generated =
      kind === "orphans"
        ? buildOrphanProposals(snapshots)
        : kind === "duplicates"
          ? buildDuplicateProposals(snapshots)
          : buildStaleNoteProposals(snapshots, { staleDays: this.settings.staleNoteDays || 90 });
    if (generated.length === 0) {
      new Notice(`Gravity: no ${kind} proposals needed right now.`);
      return;
    }
    if (this.settings.dryRun) {
      new DryRunResultModal(this.app, {
        summary: `Local ${kind} scan previewed ${generated.length} proposal(s).`,
        digestMarkdown: "",
        memoryUpdates: [],
        proposals: generated,
        dryRun: true,
      }).open();
      return;
    }
    const added = this.proposals.addProposals(generated);
    new Notice(
      `Gravity: queued ${added.length} ${kind} proposal${added.length === 1 ? "" : "s"} for review.`
    );
    const view = await this.activateView();
    view?.switchTab("proposals");
  }

  openPayloadPreviewModal(focus?: string): void {
    const payload = this.scheduler.buildSynthesisPayload(focus);
    new PayloadPreviewModal(this.app, payload).open();
  }

  openTeachGravityModal(initialText = "", sourceNote?: string): void {
    new TeachGravityModal(this.app, {
      initialText,
      sourceNote,
      onSave: async (text, polarity, pinned) => {
        await this.memory.teachRule(text, polarity, { sourceNote, pinned });
        new Notice(
          `Taught Gravity (${polarity === "always" ? "always do this" : "never do this"}) as origin:user_explicit.`
        );
        for (const leaf of this.app.workspace.getLeavesOfType(GRAVITY_VIEW_TYPE)) {
          if (leaf.view instanceof GravityView) {
            leaf.view.refreshAll();
          }
        }
      },
    }).open();
  }

  async runSynthesisWithNotice(
    focus?: string,
    options?: { dryRun?: boolean }
  ): Promise<void> {
    const isDryRun = options?.dryRun ?? this.settings.dryRun;
    new Notice(
      isDryRun
        ? "Gravity: running dry-run synthesis (nothing will be queued)..."
        : focus
          ? "Gravity: finding links & templates..."
          : "Gravity: synthesizing vault..."
    );
    try {
      const result = await this.scheduler.runSynthesis(true, focus, { dryRun: isDryRun });
      if (!result) {
        new Notice("Gravity: nothing new to synthesize.");
        return;
      }
      const count = result.proposals?.length ?? 0;
      if (result.dryRun) {
        new Notice(
          `Gravity dry run complete: ${count} proposal${count === 1 ? "" : "s"} previewed (nothing queued).`,
          5000
        );
        new DryRunResultModal(this.app, result).open();
        return;
      }
      const shapeSuffix = result.vaultShapeInsight ? `\n${result.vaultShapeInsight}` : "";
      new Notice(
        `Gravity synthesis complete: ${count} proposal${count === 1 ? "" : "s"} queued.${shapeSuffix}`,
        7000
      );
    } catch (err) {
      new Notice(`Gravity synthesis failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async runEvolutionWithNotice(): Promise<void> {
    new Notice("Gravity: evolving memory & playbooks from feedback...");
    try {
      const result = await this.scheduler.runEvolution();
      const memCount = result.memoryUpdates?.length ?? 0;
      const propCount = result.proposals?.length ?? 0;
      new Notice(`Gravity evolved: ${memCount} memory update(s), ${propCount} proposal(s).`);
    } catch (err) {
      new Notice(`Gravity evolution failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private createVaultFileAdapter(): VaultFileAdapter {
    return {
      readNote: async (vaultPath) => {
        const f = this.app.vault.getAbstractFileByPath(vaultPath);
        if (!(f instanceof TFile)) return null;
        return this.app.vault.read(f);
      },
      writeNote: async (vaultPath, content) => {
        const f = this.app.vault.getAbstractFileByPath(vaultPath);
        if (!(f instanceof TFile)) {
          throw new Error(`Note not found: ${vaultPath}`);
        }
        this.journal.suppressPath(vaultPath);
        await this.app.vault.modify(f, content);
      },
      createNote: async (vaultPath, content) => {
        this.journal.suppressPath(vaultPath);
        await this.app.vault.create(vaultPath, content);
      },
      deleteNote: async (vaultPath) => {
        const f = this.app.vault.getAbstractFileByPath(vaultPath);
        if (!(f instanceof TFile)) return;
        this.journal.suppressPath(vaultPath);
        await this.app.vault.delete(f);
      },
      ensureFolder: async (folderPath) => {
        const parts = folderPath.split("/").filter(Boolean);
        let cur = "";
        for (const part of parts) {
          cur = cur ? `${cur}/${part}` : part;
          if (!this.app.vault.getAbstractFileByPath(cur)) {
            await this.app.vault.createFolder(cur);
          }
        }
      },
      moveNote: async (fromPath, toPath) => {
        const f = this.app.vault.getAbstractFileByPath(fromPath);
        if (!(f instanceof TFile)) {
          throw new Error(`Note not found: ${fromPath}`);
        }
        this.journal.suppressPath(fromPath);
        this.journal.suppressPath(toPath);
        await this.app.fileManager.renameFile(f, toPath);
      },
      patchFrontmatter: async (vaultPath, patch) => {
        const f = this.app.vault.getAbstractFileByPath(vaultPath);
        if (!(f instanceof TFile)) {
          throw new Error(`Note not found: ${vaultPath}`);
        }
        this.journal.suppressPath(vaultPath);
        await this.app.fileManager.processFrontMatter(f, (fm) => {
          for (const [k, v] of Object.entries(patch)) {
            fm[k] = v;
          }
        });
      },
    };
  }

  async applyProposal(
    id: string,
    editedContent?: string,
    options?: { attachmentMoves?: Array<{ from: string; to: string }> }
  ): Promise<Proposal> {
    return this.proposals.applyProposal(id, this.createVaultFileAdapter(), editedContent, options);
  }

  async revertProposal(id: string, reason?: string): Promise<Proposal> {
    return this.proposals.revertProposal(id, this.createVaultFileAdapter(), reason);
  }

  async computeMoveImpact(targetPath: string, destinationPath: string): Promise<MoveImpactReport> {
    const mdFiles = this.app.vault.getMarkdownFiles();
    const vaultNotes = await Promise.all(
      mdFiles.map(async (f) => ({
        path: f.path,
        content: await this.app.vault.cachedRead(f),
      }))
    );
    const allVaultPaths = this.app.vault.getFiles().map((f) => f.path);
    const resolvedLinks = this.app.metadataCache.resolvedLinks as
      | Record<string, Record<string, number>>
      | undefined;

    return computeMoveImpact({
      targetPath,
      destinationPath,
      vaultNotes,
      allVaultPaths,
      resolvedLinks,
    });
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
