import fs from "node:fs";
import path from "node:path";
import type { VaultEventRecord } from "../types";

interface CursorState {
  lastProcessedLine: number;
  lastSynthesisAt?: string;
}

export class EventJournal {
  private eventsFile: string;
  private cursorFile: string;
  private getIgnoredFolders: () => string[];
  private debounceMs: number;
  private pending = new Map<string, { record: VaultEventRecord; timer: ReturnType<typeof setTimeout> }>();
  private suppressedUntil = new Map<string, number>();

  constructor(
    stateDir: string,
    getIgnoredFolders: () => string[],
    debounceMs = 1500
  ) {
    fs.mkdirSync(stateDir, { recursive: true });
    this.eventsFile = path.join(stateDir, "events.jsonl");
    this.cursorFile = path.join(stateDir, "cursor.json");
    this.getIgnoredFolders = getIgnoredFolders;
    this.debounceMs = debounceMs;
  }

  /**
   * Temporarily suppresses vault watcher events for paths touched by Gravity
   * itself (e.g., when applying an approved proposal) so self-edits don't
   * re-trigger synthesis as new unprocessed user activity.
   */
  suppressPath(vaultPath: string, durationMs = 4000): void {
    const normalized = vaultPath.replace(/^\/+/, "");
    this.suppressedUntil.set(normalized, Date.now() + durationMs);
  }

  private isSuppressed(vaultPath: string): boolean {
    const normalized = vaultPath.replace(/^\/+/, "");
    const until = this.suppressedUntil.get(normalized);
    if (!until) return false;
    if (Date.now() > until) {
      this.suppressedUntil.delete(normalized);
      return false;
    }
    return true;
  }

  isIgnored(vaultPath: string): boolean {
    const normalized = vaultPath.replace(/^\/+/, "");
    return this.getIgnoredFolders().some((prefix) => {
      const clean = prefix.replace(/^\/+|\/+$/g, "");
      if (!clean) return false;
      return normalized === clean || normalized.startsWith(`${clean}/`);
    });
  }

  record(kind: VaultEventRecord["kind"], vaultPath: string, oldPath?: string): void {
    if (this.isIgnored(vaultPath)) return;
    if (this.isSuppressed(vaultPath) || (oldPath && this.isSuppressed(oldPath))) return;

    const record: VaultEventRecord = {
      ts: new Date().toISOString(),
      kind,
      path: vaultPath,
      ...(oldPath ? { oldPath } : {}),
    };

    const key = `${kind}:${vaultPath}`;
    const existing = this.pending.get(key);
    if (existing) {
      clearTimeout(existing.timer);
    }

    if (this.debounceMs <= 0) {
      this.appendRecord(record);
      return;
    }

    const timer = setTimeout(() => {
      this.pending.delete(key);
      this.appendRecord(record);
    }, this.debounceMs);

    this.pending.set(key, { record, timer });
  }

  flushPending(): void {
    for (const [key, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(key);
      this.appendRecord(entry.record);
    }
  }

  private appendRecord(record: VaultEventRecord): void {
    fs.appendFileSync(this.eventsFile, JSON.stringify(record) + "\n", "utf8");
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
