import fs from "node:fs";
import path from "node:path";
import type { ProposalTypeStats } from "./feedbackStats";
import type {
  FeedbackRecord,
  FileSnapshotEntry,
  Proposal,
  ProposalSnapshot,
  ProposalType,
} from "../types";

export function estimateProposalValue(
  proposal: Pick<Proposal, "type" | "confidence">,
  statsByType?: Map<ProposalType, ProposalTypeStats>
): number {
  const base = Math.max(0, Math.min(1, proposal.confidence ?? 0.5));
  const stat = statsByType?.get(proposal.type);
  if (!stat || stat.status === "insufficient-data") {
    return base;
  }
  if (stat.status === "suppressed") {
    return base * 0.25;
  }
  if (stat.status === "downranked") {
    return base * 0.65;
  }
  // Healthy type: boost slightly proportional to approval rate (0.9x .. 1.15x)
  const multiplier = 0.9 + stat.approvalRate * 0.25;
  return base * multiplier;
}

export interface VaultFileAdapter {
  readNote(vaultPath: string): Promise<string | null>;
  writeNote(vaultPath: string, content: string): Promise<void>;
  createNote(vaultPath: string, content: string): Promise<void>;
  deleteNote?(vaultPath: string): Promise<void>;
  ensureFolder(folderPath: string): Promise<void>;
  moveNote(fromPath: string, toPath: string): Promise<void>;
  patchFrontmatter(vaultPath: string, patch: Record<string, unknown>): Promise<void>;
}

function sanitizeSnapshotId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export class ProposalStore {
  private stateDir: string;
  private storeFile: string;
  private snapshotsDir: string;
  private proposals: Proposal[] = [];
  private onFeedback: (record: FeedbackRecord) => Promise<void>;
  private listeners = new Set<() => void>();

  constructor(
    stateDir: string,
    onFeedback: (record: FeedbackRecord) => Promise<void>
  ) {
    fs.mkdirSync(stateDir, { recursive: true });
    this.stateDir = stateDir;
    this.storeFile = path.join(stateDir, "proposals.json");
    this.snapshotsDir = path.join(stateDir, "snapshots");
    this.onFeedback = onFeedback;
    this.load();
  }

  getSnapshotPath(proposalId: string): string {
    return path.join(this.snapshotsDir, `${sanitizeSnapshotId(proposalId)}.json`);
  }

  hasSnapshot(proposalId: string): boolean {
    return fs.existsSync(this.getSnapshotPath(proposalId));
  }

  getSnapshot(proposalId: string): ProposalSnapshot | null {
    const snapPath = this.getSnapshotPath(proposalId);
    if (!fs.existsSync(snapPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(snapPath, "utf8")) as ProposalSnapshot;
    } catch {
      return null;
    }
  }

  private saveSnapshot(snapshot: ProposalSnapshot): void {
    fs.mkdirSync(this.snapshotsDir, { recursive: true });
    fs.writeFileSync(
      this.getSnapshotPath(snapshot.proposalId),
      JSON.stringify(snapshot, null, 2),
      "utf8"
    );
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

  /**
   * Returns pending proposals ranked by estimated value (confidence × historical
   * approval-rate multiplier), capped to the top `limit` entries.
   */
  listPendingRanked(options?: {
    stats?: ProposalTypeStats[];
    limit?: number;
  }): { visible: Proposal[]; overflowCount: number; totalPending: number } {
    const statsByType = new Map<ProposalType, ProposalTypeStats>();
    for (const s of options?.stats ?? []) {
      statsByType.set(s.type, s);
    }

    const pending = this.listPending().sort((a, b) => {
      const diff =
        estimateProposalValue(b, statsByType) - estimateProposalValue(a, statsByType);
      if (Math.abs(diff) > 1e-6) return diff;
      return b.createdAt.localeCompare(a.createdAt);
    });

    const limit =
      options?.limit !== undefined && options.limit >= 1 ? options.limit : pending.length;
    const visible = pending.slice(0, limit);
    return {
      visible,
      overflowCount: Math.max(0, pending.length - visible.length),
      totalPending: pending.length,
    };
  }

  /**
   * Marks pending proposals older than `expiryDays` as `expired`.
   */
  expireStaleProposals(expiryDays = 14, now = new Date()): Proposal[] {
    const cutoffMs = now.getTime() - Math.max(1, expiryDays) * 86_400_000;
    const expired: Proposal[] = [];
    const nowIso = now.toISOString();

    for (const p of this.proposals) {
      if (p.status !== "pending") continue;
      const createdMs = Date.parse(p.createdAt);
      if (!Number.isNaN(createdMs) && createdMs < cutoffMs) {
        p.status = "expired";
        p.resolvedAt = nowIso;
        expired.push(p);
      }
    }

    if (expired.length > 0) {
      this.persist();
    }
    return expired;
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
   * Before writing, moving, creating, or patching anything, snapshots affected notes
   * (content and path) into the plugin state directory keyed by proposal id.
   * If `editedContent` differs from the proposed content, records an `edited`
   * PRELUDE-style implicit telemetry signal so Gravity learns from the edit delta.
   */
  async applyProposal(
    id: string,
    adapter: VaultFileAdapter,
    editedContent?: string,
    options?: { attachmentMoves?: Array<{ from: string; to: string }> }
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

    const snapshotEntries: FileSnapshotEntry[] = [];

    if (op.kind === "append") {
      const existing = await adapter.readNote(proposal.targetPath);
      if (existing === null) {
        throw new Error(`Target note not found: ${proposal.targetPath}`);
      }
      snapshotEntries.push({ path: proposal.targetPath, existed: true, content: existing });
      this.saveSnapshot({
        proposalId: proposal.id,
        takenAt: new Date().toISOString(),
        operationKind: op.kind,
        targetPath: proposal.targetPath,
        entries: snapshotEntries,
      });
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
      snapshotEntries.push({ path: proposal.targetPath, existed: true, content: existing });
      this.saveSnapshot({
        proposalId: proposal.id,
        takenAt: new Date().toISOString(),
        operationKind: op.kind,
        targetPath: proposal.targetPath,
        entries: snapshotEntries,
      });
      const updated = existing.replace(op.search, effectiveContent);
      await adapter.writeNote(proposal.targetPath, updated);
    } else if (op.kind === "frontmatter") {
      if (!op.frontmatterPatch) {
        throw new Error("Frontmatter proposal missing frontmatterPatch");
      }
      const existing = await adapter.readNote(proposal.targetPath);
      if (existing === null) {
        throw new Error(`Target note not found: ${proposal.targetPath}`);
      }
      snapshotEntries.push({ path: proposal.targetPath, existed: true, content: existing });
      this.saveSnapshot({
        proposalId: proposal.id,
        takenAt: new Date().toISOString(),
        operationKind: op.kind,
        targetPath: proposal.targetPath,
        entries: snapshotEntries,
      });
      await adapter.patchFrontmatter(proposal.targetPath, op.frontmatterPatch);
    } else if (op.kind === "create") {
      const existing = await adapter.readNote(proposal.targetPath);
      snapshotEntries.push({
        path: proposal.targetPath,
        existed: existing !== null,
        ...(existing !== null ? { content: existing } : {}),
      });
      this.saveSnapshot({
        proposalId: proposal.id,
        takenAt: new Date().toISOString(),
        operationKind: op.kind,
        targetPath: proposal.targetPath,
        entries: snapshotEntries,
      });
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
      const existing = await adapter.readNote(proposal.targetPath);
      if (existing === null) {
        throw new Error(`Target note not found: ${proposal.targetPath}`);
      }
      snapshotEntries.push({
        path: proposal.targetPath,
        existed: true,
        content: existing,
        movedFrom: proposal.targetPath,
        movedTo: dest,
      });
      const attachmentMoves = options?.attachmentMoves ?? [];
      for (const att of attachmentMoves) {
        snapshotEntries.push({
          path: att.from,
          existed: true,
          movedFrom: att.from,
          movedTo: att.to,
        });
      }
      this.saveSnapshot({
        proposalId: proposal.id,
        takenAt: new Date().toISOString(),
        operationKind: op.kind,
        targetPath: proposal.targetPath,
        destinationPath: dest,
        entries: snapshotEntries,
      });
      const parentDir = path.posix.dirname(dest);
      if (parentDir && parentDir !== ".") {
        await adapter.ensureFolder(parentDir);
      }
      await adapter.moveNote(proposal.targetPath, dest);
      for (const att of attachmentMoves) {
        const attDir = path.posix.dirname(att.to);
        if (attDir && attDir !== ".") {
          await adapter.ensureFolder(attDir);
        }
        await adapter.moveNote(att.from, att.to);
      }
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

  /**
   * Reverts an already-applied (`approved` or `edited`) proposal using its
   * pre-apply snapshot, restores original content or path, marks the proposal
   * `reverted`, and logs a distinct `reverted` feedback signal.
   */
  async revertProposal(
    id: string,
    adapter: VaultFileAdapter,
    reason?: string
  ): Promise<Proposal> {
    const proposal = this.getById(id);
    if (!proposal) {
      throw new Error(`Proposal not found: ${id}`);
    }
    if (proposal.status !== "approved" && proposal.status !== "edited") {
      throw new Error(`Proposal ${id} cannot be undone (status: ${proposal.status})`);
    }

    const snapshot = this.getSnapshot(id);
    if (!snapshot) {
      throw new Error(`No snapshot found for proposal ${id}`);
    }

    if (snapshot.operationKind === "move") {
      // Restore moved files in reverse order (attachments first, then note)
      for (const entry of [...snapshot.entries].reverse()) {
        if (!entry.movedFrom || !entry.movedTo) continue;
        const parentDir = path.posix.dirname(entry.movedFrom);
        if (parentDir && parentDir !== ".") {
          await adapter.ensureFolder(parentDir);
        }
        await adapter.moveNote(entry.movedTo, entry.movedFrom);
      }
    } else if (snapshot.operationKind === "create") {
      for (const entry of snapshot.entries) {
        if (!entry.existed) {
          if (!adapter.deleteNote) {
            throw new Error("Vault adapter does not support deleting created notes during undo.");
          }
          await adapter.deleteNote(entry.path);
        } else {
          await adapter.writeNote(entry.path, entry.content ?? "");
        }
      }
    } else {
      // append, replace, frontmatter
      for (const entry of snapshot.entries) {
        const current = await adapter.readNote(entry.path);
        if (current === null) {
          const parentDir = path.posix.dirname(entry.path);
          if (parentDir && parentDir !== ".") {
            await adapter.ensureFolder(parentDir);
          }
          await adapter.createNote(entry.path, entry.content ?? "");
        } else {
          await adapter.writeNote(entry.path, entry.content ?? "");
        }
      }
    }

    proposal.status = "reverted";
    proposal.revertedAt = new Date().toISOString();
    this.persist();

    await this.onFeedback({
      ts: proposal.revertedAt,
      proposalId: proposal.id,
      proposalType: proposal.type,
      targetPath: proposal.targetPath,
      title: proposal.title,
      outcome: "reverted",
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    });

    return proposal;
  }
}
