import fs from "node:fs";
import path from "node:path";
import type { VaultEventRecord } from "../types";

interface CursorState {
  lastProcessedLine: number;
  lastSynthesisAt?: string;
}

function normalizeVaultPath(vaultPath: string): string {
  return vaultPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

export class EventJournal {
  private eventsFile: string;
  private cursorFile: string;
  private getIgnoredFolders: () => string[];
  private isExtraExcluded?: (vaultPath: string) => boolean;
  private debounceMs: number;
  private batchFlushMs: number;
  /** Per-file debounce timers keyed strictly by normalized file path. */
  private pending = new Map<
    string,
    { record: VaultEventRecord; timer: ReturnType<typeof setTimeout> }
  >();
  /** Matured events queued for a single batched appendFileSync write. */
  private writeQueue: VaultEventRecord[] = [];
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private suppressedUntil = new Map<string, number>();

  constructor(
    stateDir: string,
    getIgnoredFolders: () => string[],
    debounceMs = 1500,
    options?: {
      batchFlushMs?: number;
      isExtraExcluded?: (vaultPath: string) => boolean;
    }
  ) {
    fs.mkdirSync(stateDir, { recursive: true });
    this.eventsFile = path.join(stateDir, "events.jsonl");
    this.cursorFile = path.join(stateDir, "cursor.json");
    this.getIgnoredFolders = getIgnoredFolders;
    this.debounceMs = debounceMs;
    this.batchFlushMs = options?.batchFlushMs ?? (debounceMs > 0 ? 250 : 0);
    this.isExtraExcluded = options?.isExtraExcluded;
  }

  /**
   * Temporarily suppresses vault watcher events for paths touched by Gravity
   * itself (e.g., when applying or reverting a proposal) so self-edits don't
   * re-trigger synthesis as new unprocessed user activity.
   */
  suppressPath(vaultPath: string, durationMs = 4000): void {
    const normalized = normalizeVaultPath(vaultPath);
    this.suppressedUntil.set(normalized, Date.now() + durationMs);
  }

  private isSuppressed(vaultPath: string): boolean {
    const normalized = normalizeVaultPath(vaultPath);
    const until = this.suppressedUntil.get(normalized);
    if (!until) return false;
    if (Date.now() > until) {
      this.suppressedUntil.delete(normalized);
      return false;
    }
    return true;
  }

  isIgnored(vaultPath: string): boolean {
    const normalized = normalizeVaultPath(vaultPath);
    const folderIgnored = this.getIgnoredFolders().some((prefix) => {
      const clean = normalizeVaultPath(prefix).replace(/\/+$/g, "");
      if (!clean) return false;
      return normalized === clean || normalized.startsWith(`${clean}/`);
    });
    if (folderIgnored) return true;
    if (this.isExtraExcluded?.(normalized)) return true;
    return false;
  }

  record(kind: VaultEventRecord["kind"], vaultPath: string, oldPath?: string): void {
    const normalizedPath = normalizeVaultPath(vaultPath);
    const normalizedOld = oldPath ? normalizeVaultPath(oldPath) : undefined;

    if (this.isIgnored(normalizedPath)) return;
    if (
      this.isSuppressed(normalizedPath) ||
      (normalizedOld && this.isSuppressed(normalizedOld))
    ) {
      return;
    }

    // If a file was renamed while oldPath had a pending debounced event, clear oldPath.
    if (kind === "rename" && normalizedOld && this.pending.has(normalizedOld)) {
      const oldEntry = this.pending.get(normalizedOld)!;
      clearTimeout(oldEntry.timer);
      this.pending.delete(normalizedOld);
    }

    let effectiveKind = kind;
    const existing = this.pending.get(normalizedPath);
    if (existing) {
      clearTimeout(existing.timer);
      if (existing.record.kind === "create" && kind === "modify") {
        effectiveKind = "create";
      } else if (existing.record.kind === "create" && kind === "delete") {
        this.pending.delete(normalizedPath);
        return;
      }
    }

    const record: VaultEventRecord = {
      ts: new Date().toISOString(),
      kind: effectiveKind,
      path: normalizedPath,
      ...(normalizedOld ? { oldPath: normalizedOld } : {}),
    };

    if (this.debounceMs <= 0) {
      this.enqueueWrite(record);
      return;
    }

    const timer = setTimeout(() => {
      this.pending.delete(normalizedPath);
      this.enqueueWrite(record);
    }, this.debounceMs);

    this.pending.set(normalizedPath, { record, timer });
  }

  private enqueueWrite(record: VaultEventRecord): void {
    this.writeQueue.push(record);
    if (this.batchFlushMs <= 0) {
      this.flushWriteQueue();
      return;
    }
    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        this.flushWriteQueue();
      }, this.batchFlushMs);
    }
  }

  private flushWriteQueue(): void {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    if (this.writeQueue.length === 0) return;
    const batch = this.writeQueue.splice(0, this.writeQueue.length);
    const payload = batch.map((r) => JSON.stringify(r)).join("\n") + "\n";
    fs.appendFileSync(this.eventsFile, payload, "utf8");
  }

  flushPending(): void {
    for (const [key, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(key);
      this.writeQueue.push(entry.record);
    }
    this.flushWriteQueue();
  }

  readCursor(): CursorState {
    if (!fs.existsSync(this.cursorFile)) {
      return { lastProcessedLine: 0 };
    }
    try {
      return JSON.parse(fs.readFileSync(this.cursorFile, "utf8")) as CursorState;
    } catch {
      return { lastProcessedLine: 0 };
    }
  }

  readUnprocessedEvents(): { events: VaultEventRecord[]; nextCursorLine: number } {
    this.flushPending();
    if (!fs.existsSync(this.eventsFile)) {
      return { events: [], nextCursorLine: 0 };
    }
    const cursor = this.readCursor();
    const lines = fs
      .readFileSync(this.eventsFile, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    const events: VaultEventRecord[] = [];
    for (let i = cursor.lastProcessedLine; i < lines.length; i++) {
      try {
        events.push(JSON.parse(lines[i]) as VaultEventRecord);
      } catch {
        // skip malformed line
      }
    }
    return { events, nextCursorLine: lines.length };
  }

  advanceCursor(nextLine: number, now = new Date()): void {
    const next: CursorState = {
      lastProcessedLine: nextLine,
      lastSynthesisAt: now.toISOString(),
    };
    fs.writeFileSync(this.cursorFile, JSON.stringify(next, null, 2), "utf8");
  }

  dispose(): void {
    this.flushPending();
  }
}
