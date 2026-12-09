import fs from "node:fs";
import path from "node:path";
import type { FeedbackRecord, Proposal } from "../types";

export interface VaultFileAdapter {
  readNote(vaultPath: string): Promise<string | null>;
  writeNote(vaultPath: string, content: string): Promise<void>;
  createNote(vaultPath: string, content: string): Promise<void>;
  ensureFolder(folderPath: string): Promise<void>;
  moveNote(fromPath: string, toPath: string): Promise<void>;
  patchFrontmatter(vaultPath: string, patch: Record<string, unknown>): Promise<void>;
}

export class ProposalStore {
  private storeFile: string;
  private proposals: Proposal[] = [];
  private onFeedback: (record: FeedbackRecord) => Promise<void>;
  private listeners = new Set<() => void>();

  constructor(
    stateDir: string,
    onFeedback: (record: FeedbackRecord) => Promise<void>
  ) {
    fs.mkdirSync(stateDir, { recursive: true });
    this.storeFile = path.join(stateDir, "proposals.json");
    this.onFeedback = onFeedback;
    this.load();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitChange(): void {
    for (const fn of this.listeners) {
      fn();
    }
  }

  private load(): void {
    if (!fs.existsSync(this.storeFile)) {
      this.proposals = [];
      return;
    }
    try {
      this.proposals = JSON.parse(fs.readFileSync(this.storeFile, "utf8")) as Proposal[];
    } catch {
      this.proposals = [];
    }
  }

  private persist(): void {
    fs.writeFileSync(this.storeFile, JSON.stringify(this.proposals, null, 2), "utf8");
    this.emitChange();
  }

  listAll(): Proposal[] {
    return [...this.proposals];
  }

  listPending(): Proposal[] {
    return this.proposals.filter((p) => p.status === "pending");
  }

  getById(id: string): Proposal | undefined {
    return this.proposals.find((p) => p.id === id);
  }

  addProposals(incoming: Array<Omit<Proposal, "status" | "createdAt">>): Proposal[] {
    const added: Proposal[] = [];
    const now = new Date().toISOString();

    for (const item of incoming) {
      const duplicate = this.proposals.some((existing) => {
        if (existing.status !== "pending") return false;
        if (existing.targetPath !== item.targetPath) return false;
        if (existing.title === item.title) return true;
        // Semantic deduplication: avoid queueing two pending moves or identical
        // operation kinds on the same target file even if wording differs.
        if (
          existing.type === item.type &&
          existing.operation.kind === item.operation.kind &&
          (existing.operation.destinationPath ?? "") ===
            (item.operation.destinationPath ?? "") &&
          (existing.operation.search ?? "") === (item.operation.search ?? "")
        ) {
          return true;
        }
        return false;
      });
      if (duplicate) continue;

      const id = item.id || `prop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const proposal: Proposal = {
        ...item,
        id,
        status: "pending",
        createdAt: now,
      };
      this.proposals.unshift(proposal);
      added.push(proposal);
    }

    if (added.length > 0) {
      this.persist();
    }
    return added;
  }

  /**
   * Safely executes a proposal against the vault via Obsidian APIs.
   * If `editedContent` differs from the proposed content, records an `edited`
   * PRELUDE-style implicit telemetry signal so Gravity learns from the edit delta.
   */
  async applyProposal(
    id: string,
    adapter: VaultFileAdapter,
    editedContent?: string
  ): Promise<Proposal> {
    const proposal = this.getById(id);
    if (!proposal) {
      throw new Error(`Proposal not found: ${id}`);
    }
    if (proposal.status !== "pending") {
      throw new Error(`Proposal ${id} is already ${proposal.status}`);
    }

    const op = proposal.operation;
    const originalContent = op.content ?? "";
    const effectiveContent = editedContent !== undefined ? editedContent : originalContent;
    const wasEdited =
      editedContent !== undefined &&
      editedContent.trim() !== originalContent.trim();

    if (op.kind === "append") {
      const existing = await adapter.readNote(proposal.targetPath);
      if (existing === null) {
        throw new Error(`Target note not found: ${proposal.targetPath}`);
      }
      const sep = existing.endsWith("\n") ? "\n" : "\n\n";
      await adapter.writeNote(proposal.targetPath, existing + sep + effectiveContent);
    } else if (op.kind === "replace") {
      const existing = await adapter.readNote(proposal.targetPath);
      if (existing === null) {
        throw new Error(`Target note not found: ${proposal.targetPath}`);
      }
      if (!op.search || !existing.includes(op.search)) {
        throw new Error(
          `Stale proposal: expected text was no longer found in ${proposal.targetPath}`
        );
      }
      const updated = existing.replace(op.search, effectiveContent);
      await adapter.writeNote(proposal.targetPath, updated);
    } else if (op.kind === "frontmatter") {
      if (!op.frontmatterPatch) {
        throw new Error("Frontmatter proposal missing frontmatterPatch");
      }
      await adapter.patchFrontmatter(proposal.targetPath, op.frontmatterPatch);
    } else if (op.kind === "create") {
      const parentDir = path.posix.dirname(proposal.targetPath);
      if (parentDir && parentDir !== ".") {
        await adapter.ensureFolder(parentDir);
      }
      await adapter.createNote(proposal.targetPath, effectiveContent);
    } else if (op.kind === "move") {
      const dest = op.destinationPath;
      if (!dest) {
        throw new Error("Move proposal missing destinationPath");
      }
      const parentDir = path.posix.dirname(dest);
      if (parentDir && parentDir !== ".") {
        await adapter.ensureFolder(parentDir);
      }
      await adapter.moveNote(proposal.targetPath, dest);
    } else {
      throw new Error(`Unsupported operation kind: ${String((op as { kind: unknown }).kind)}`);
    }

    proposal.status = wasEdited ? "edited" : "approved";
    proposal.resolvedAt = new Date().toISOString();
    if (wasEdited) {
      proposal.editedContent = effectiveContent;
    }
    this.persist();

    await this.onFeedback({
      ts: proposal.resolvedAt,
      proposalId: proposal.id,
      proposalType: proposal.type,
      targetPath: proposal.targetPath,
      title: proposal.title,
      outcome: wasEdited ? "edited" : "approved",
      ...(wasEdited
        ? {
            proposedSnippet: originalContent.slice(0, 300),
            appliedSnippet: effectiveContent.slice(0, 300),
          }
        : {}),
    });

    return proposal;
  }

  async rejectProposal(id: string, reason?: string): Promise<Proposal> {
    const proposal = this.getById(id);
    if (!proposal) {
      throw new Error(`Proposal not found: ${id}`);
    }
    proposal.status = "rejected";
    proposal.resolvedAt = new Date().toISOString();
    proposal.rejectionReason = reason?.trim() || undefined;
    this.persist();

    await this.onFeedback({
      ts: proposal.resolvedAt,
      proposalId: proposal.id,
      proposalType: proposal.type,
      targetPath: proposal.targetPath,
      title: proposal.title,
      outcome: "rejected",
      reason: proposal.rejectionReason,
    });

    return proposal;
  }
}
