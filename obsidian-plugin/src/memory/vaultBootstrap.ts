import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type {
  FeedbackRecord,
  GravitySettings,
  MemoryAuditRecord,
  MemoryBullet,
  MemoryOrigin,
  MemorySectionKey,
  MemoryUpdate,
  RunUsageMetrics,
  RunUsageRecord,
} from "../types";

export function formatUsageSummary(usage: RunUsageMetrics): string {
  const parts: string[] = [];
  if (usage.totalTokens !== undefined) {
    const prefix = usage.estimated ? "~" : "";
    const detail =
      usage.inputTokens !== undefined && usage.outputTokens !== undefined
        ? ` (${usage.inputTokens} in / ${usage.outputTokens} out)`
        : "";
    parts.push(`${prefix}${usage.totalTokens} tok${detail}${usage.estimated ? " est." : ""}`);
  }
  if (usage.estimatedCostUsd !== undefined) {
    parts.push(`$${usage.estimatedCostUsd.toFixed(4)}`);
  }
  if (usage.durationSeconds !== undefined) {
    parts.push(`${usage.durationSeconds.toFixed(1)}s`);
  }
  return parts.join(" · ") || "usage unavailable";
}

const execFileAsync = promisify(execFile);

export const BRAIN_CHAR_BUDGET = 2500;

export interface BrainSectionMap {
  user_model: string[];
  emerging_taxonomy: string[];
  active_focus: string[];
  recent_feedback: string[];
}

export const SECTION_HEADINGS: Record<MemorySectionKey, string> = {
  user_model: "## User Model",
  emerging_taxonomy: "## Emerging Taxonomy",
  active_focus: "## Active Focus",
  recent_feedback: "## Recent Feedback",
};

export const SECTION_LABELS: Record<MemorySectionKey, string> = {
  user_model: "User Model",
  emerging_taxonomy: "Emerging Taxonomy",
  active_focus: "Active Focus",
  recent_feedback: "Recent Feedback",
};

export function todayIsoDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function addDaysIso(days: number, now = new Date()): string {
  const copy = new Date(now.getTime() + days * 86_400_000);
  return copy.toISOString().slice(0, 10);
}

export function formatMemoryBullet(update: MemoryUpdate, now = new Date()): string {
  const date = todayIsoDate(now);
  const pinned = Boolean(update.pinned);
  const expires = pinned ? "never" : addDaysIso(90, now);
  const pinnedPart = pinned ? " | pinned" : "";
  const sourceSuffix = update.sourceNote
    ? ` (source: [[${update.sourceNote.replace(/\.md$/i, "")}]])`
    : "";
  const prefix = update.action === "contest" ? "[CONTESTED] " : "";
  return `- [${date} | origin:${update.origin}${pinnedPart} | expires:${expires}] ${prefix}${update.text.trim()}${sourceSuffix}`;
}

export function serializeMemoryBullet(bullet: MemoryBullet): string {
  const date = bullet.createdDate || todayIsoDate();
  const pinnedPart = bullet.pinned ? " | pinned" : "";
  const expires = bullet.pinned ? "never" : bullet.expires || addDaysIso(90);
  const contestedPart = bullet.contested ? "[CONTESTED] " : "";
  const sourceSuffix = bullet.sourceNote
    ? ` (source: [[${bullet.sourceNote.replace(/\.md$/i, "")}]])`
    : "";
  return `- [${date} | origin:${bullet.origin}${pinnedPart} | expires:${expires}] ${contestedPart}${bullet.text.trim()}${sourceSuffix}`;
}

export function parseMemoryBullet(
  rawLine: string,
  section: MemorySectionKey,
  index: number
): MemoryBullet {
  const trimmed = rawLine.trim();
  const withoutDash = trimmed.replace(/^-\s+/, "");

  let createdDate = "";
  let origin: MemoryOrigin = section === "recent_feedback" ? "user_explicit" : "vault_note";
  let expires = "";
  let pinned = false;
  let rest = withoutDash;

  const metaMatch = withoutDash.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (metaMatch) {
    const meta = metaMatch[1];
    rest = metaMatch[2] ?? "";
    const parts = meta.split("|").map((p) => p.trim());
    for (const part of parts) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(part)) {
        createdDate = part;
      } else if (part.startsWith("origin:")) {
        const val = part.slice("origin:".length).trim();
        if (val === "user_explicit" || val === "user_edit" || val === "vault_note") {
          origin = val;
        }
      } else if (part.startsWith("expires:")) {
        expires = part.slice("expires:".length).trim();
      } else if (part === "pinned") {
        pinned = true;
      }
    }
  }

  if (expires === "never") {
    pinned = true;
  }

  let contested = false;
  if (rest.startsWith("[CONTESTED] ")) {
    contested = true;
    rest = rest.slice("[CONTESTED] ".length);
  }

  let sourceNote: string | undefined;
  const sourceMatch = rest.match(/\s*\(source:\s*\[\[([^\]]+)\]\]\)\s*$/);
  if (sourceMatch) {
    sourceNote = sourceMatch[1];
    rest = rest.slice(0, sourceMatch.index).trim();
  }

  return {
    section,
    index,
    raw: trimmed,
    text: rest.trim(),
    createdDate,
    origin,
    expires: pinned ? "never" : expires || (createdDate ? addDaysIso(90, new Date(`${createdDate}T00:00:00Z`)) : "+90d"),
    pinned,
    contested,
    ...(sourceNote ? { sourceNote } : {}),
  };
}

export function parseAllMemoryBullets(markdown: string): MemoryBullet[] {
  const sections = parseBrainMarkdown(markdown);
  const bullets: MemoryBullet[] = [];
  for (const section of Object.keys(SECTION_HEADINGS) as MemorySectionKey[]) {
    sections[section].forEach((rawLine, index) => {
      bullets.push(parseMemoryBullet(rawLine, section, index));
    });
  }
  return bullets;
}

export function parseBrainMarkdown(content: string): BrainSectionMap {
  const sections: BrainSectionMap = {
    user_model: [],
    emerging_taxonomy: [],
    active_focus: [],
    recent_feedback: [],
  };

  let current: keyof BrainSectionMap | null = null;
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (line === SECTION_HEADINGS.user_model) {
      current = "user_model";
      continue;
    }
    if (line === SECTION_HEADINGS.emerging_taxonomy) {
      current = "emerging_taxonomy";
      continue;
    }
    if (line === SECTION_HEADINGS.active_focus) {
      current = "active_focus";
      continue;
    }
    if (line === SECTION_HEADINGS.recent_feedback) {
      current = "recent_feedback";
      continue;
    }
    if (current && line.startsWith("- ")) {
      sections[current].push(line);
    }
  }

  return sections;
}

export function isBulletExpired(bullet: MemoryBullet, now = new Date()): boolean {
  if (bullet.pinned || bullet.expires === "never") return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(bullet.expires)) {
    return bullet.expires < todayIsoDate(now);
  }
  return false;
}

export function pruneExpiredBullets(
  sections: BrainSectionMap,
  now = new Date()
): string[] {
  const archived: string[] = [];
  const today = todayIsoDate(now);
  for (const key of Object.keys(SECTION_HEADINGS) as MemorySectionKey[]) {
    const list = sections[key];
    for (let i = list.length - 1; i >= 0; i--) {
      const parsed = parseMemoryBullet(list[i], key, i);
      if (isBulletExpired(parsed, now)) {
        archived.push(`${list[i]} (expired ${today} from ${key})`);
        list.splice(i, 1);
      }
    }
  }
  return archived;
}

export function renderBrainMarkdown(
  sections: BrainSectionMap,
  now = new Date()
): {
  markdown: string;
  archived: string[];
} {
  const archived: string[] = pruneExpiredBullets(sections, now);

  const render = () => {
    const blocks: string[] = ["# Gravity Brain", ""];
    for (const key of Object.keys(SECTION_HEADINGS) as Array<keyof BrainSectionMap>) {
      blocks.push(SECTION_HEADINGS[key]);
      if (sections[key].length === 0) {
        blocks.push("_Nothing recorded yet._");
      } else {
        blocks.push(...sections[key]);
      }
      blocks.push("");
    }
    return blocks.join("\n").trim() + "\n";
  };

  // Enforce strict <= 2,500 byte core budget by archiving oldest UNPINNED bullets first.
  let markdown = render();
  const pruneOrder: Array<keyof BrainSectionMap> = [
    "recent_feedback",
    "active_focus",
    "emerging_taxonomy",
    "user_model",
  ];

  const byteLen = (s: string) => Buffer.byteLength(s, "utf8");

  while (byteLen(markdown) > BRAIN_CHAR_BUDGET) {
    let pruned = false;
    // Pass 1: prefer pruning oldest unpinned bullet (leaving at least 1 if possible, or down to 0 if needed)
    for (const minKeep of [1, 0]) {
      for (const key of pruneOrder) {
        const idx = sections[key].findIndex(
          (line, i) => !parseMemoryBullet(line, key, i).pinned
        );
        if (idx !== -1 && sections[key].length > minKeep) {
          const [removed] = sections[key].splice(idx, 1);
          if (removed) {
            archived.push(`${removed} (archived from ${key})`);
            pruned = true;
            break;
          }
        }
      }
      if (pruned) break;
    }

    // Pass 2: if only pinned bullets remain and we still exceed budget, prune oldest pinned
    if (!pruned) {
      for (const key of pruneOrder) {
        if (sections[key].length > 0) {
          const oldest = sections[key].shift();
          if (oldest) {
            archived.push(`${oldest} (archived from ${key} due to budget)`);
            pruned = true;
            break;
          }
        }
      }
    }

    if (!pruned) break;
    markdown = render();
  }

  return { markdown, archived };
}

/**
 * Pure transformation applying governed P-Mem operations (`accept`, `contest`,
 * `revoke`, `resolve`) to brain markdown while enforcing the 2,500-char budget.
 */
export function applyMemoryUpdatesToMarkdown(
  existingMarkdown: string,
  updates: MemoryUpdate[],
  now = new Date()
): { markdown: string; archived: string[] } {
  const sections = parseBrainMarkdown(existingMarkdown);
  const archived: string[] = [];

  for (const update of updates) {
    const list = sections[update.section];
    if (!list) continue;

    if (update.replaces) {
      const needle = update.replaces.trim().toLowerCase();
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].toLowerCase().includes(needle)) {
          archived.push(`${list[i]} (superseded ${todayIsoDate(now)})`);
          list.splice(i, 1);
        }
      }
    }

    if (update.action === "revoke") {
      const needle = update.text.trim().toLowerCase();
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].toLowerCase().includes(needle)) {
          archived.push(`${list[i]} (revoked ${todayIsoDate(now)})`);
          list.splice(i, 1);
        }
      }
      continue;
    }

    const bullet = formatMemoryBullet(update, now);
    const normalizedText = update.text.trim().toLowerCase();
    const alreadyExists = list.some((line) => line.toLowerCase().includes(normalizedText));
    if (!alreadyExists) {
      list.push(bullet);
    }
  }

  const rendered = renderBrainMarkdown(sections, now);
  return {
    markdown: rendered.markdown,
    archived: [...archived, ...rendered.archived],
  };
}

export class VaultMemoryManager {
  private vaultRoot: string;
  private pluginId: string;
  private getSettings: () => GravitySettings;

  constructor(vaultRoot: string, pluginId: string, getSettings: () => GravitySettings) {
    this.vaultRoot = vaultRoot;
    this.pluginId = pluginId;
    this.getSettings = getSettings;
  }

  /** Hidden internal state inside `.obsidian/plugins/<id>/state/` (zero vault clutter). */
  getStateDir(): string {
    const dir = path.join(this.vaultRoot, ".obsidian", "plugins", this.pluginId, "state");
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  getAgentDir(): string {
    return path.join(this.vaultRoot, this.getSettings().agentFolder || "_gravity");
  }

  getBrainPath(): string {
    return path.join(this.getAgentDir(), "brain.md");
  }

  getBrainVaultRelPath(): string {
    const folder = this.getSettings().agentFolder || "_gravity";
    return `${folder}/brain.md`;
  }

  hasBrainFile(): boolean {
    return fs.existsSync(this.getBrainPath());
  }

  readBrain(): string {
    const brainPath = this.getBrainPath();
    if (!fs.existsSync(brainPath)) return "";
    return fs.readFileSync(brainPath, "utf8");
  }

  listMemoryBullets(): MemoryBullet[] {
    return parseAllMemoryBullets(this.readBrain());
  }

  getBrainByteSize(): number {
    return Buffer.byteLength(this.readBrain(), "utf8");
  }

  saveVaultShapeInsight(insight: string, now = new Date()): void {
    if (!insight.trim()) return;
    const shapeFile = path.join(this.getStateDir(), "vault-shape.json");
    fs.writeFileSync(
      shapeFile,
      JSON.stringify({ insight: insight.trim(), updatedAt: now.toISOString() }, null, 2),
      "utf8"
    );
  }

  readVaultShapeInsight(): { insight: string; updatedAt: string } | null {
    const shapeFile = path.join(this.getStateDir(), "vault-shape.json");
    if (!fs.existsSync(shapeFile)) return null;
    try {
      return JSON.parse(fs.readFileSync(shapeFile, "utf8")) as {
        insight: string;
        updatedAt: string;
      };
    } catch {
      return null;
    }
  }

  listPlaybooks(): Array<{ name: string; relPath: string }> {
    const folder = this.getSettings().agentFolder || "_gravity";
    const playbooksDir = path.join(this.getAgentDir(), "playbooks");
    if (!fs.existsSync(playbooksDir)) return [];
    return fs
      .readdirSync(playbooksDir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .map((f) => ({ name: f.replace(/\.md$/i, ""), relPath: `${folder}/playbooks/${f}` }));
  }

  listDigests(): Array<{ name: string; relPath: string }> {
    const folder = this.getSettings().agentFolder || "_gravity";
    const digestsDir = path.join(this.getAgentDir(), "digests");
    if (!fs.existsSync(digestsDir)) return [];
    return fs
      .readdirSync(digestsDir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .reverse()
      .map((f) => ({ name: f.replace(/\.md$/i, ""), relPath: `${folder}/digests/${f}` }));
  }

  private appendArchiveLines(lines: string[]): void {
    if (lines.length === 0) return;
    const agentDir = this.getAgentDir();
    fs.mkdirSync(agentDir, { recursive: true });
    const archivePath = path.join(agentDir, "archive.md");
    const prefix = fs.existsSync(archivePath) ? "" : "# Gravity Memory Archive\n\n";
    fs.appendFileSync(archivePath, prefix + lines.join("\n") + "\n", "utf8");
  }

  private recordMemoryAudit(record: MemoryAuditRecord): void {
    const auditFile = path.join(this.getStateDir(), "memory-audit.jsonl");
    fs.appendFileSync(auditFile, JSON.stringify(record) + "\n", "utf8");
  }

  readMemoryAudit(limit = 50): MemoryAuditRecord[] {
    const auditFile = path.join(this.getStateDir(), "memory-audit.jsonl");
    if (!fs.existsSync(auditFile)) return [];
    const lines = fs
      .readFileSync(auditFile, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const records: MemoryAuditRecord[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        records.push(JSON.parse(line) as MemoryAuditRecord);
      } catch {
        // skip malformed
      }
    }
    return records;
  }

  recordRunUsage(record: RunUsageRecord): void {
    const usageFile = path.join(this.getStateDir(), "usage.jsonl");
    fs.appendFileSync(usageFile, JSON.stringify(record) + "\n", "utf8");
  }

  readRecentUsage(limit = 10): RunUsageRecord[] {
    const usageFile = path.join(this.getStateDir(), "usage.jsonl");
    if (!fs.existsSync(usageFile)) return [];
    const lines = fs
      .readFileSync(usageFile, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const records: RunUsageRecord[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        records.push(JSON.parse(line) as RunUsageRecord);
      } catch {
        // skip malformed
      }
    }
    return records.reverse();
  }

  async editMemoryBullet(
    section: MemorySectionKey,
    index: number,
    newText: string,
    now = new Date()
  ): Promise<MemoryBullet> {
    const cleaned = newText.replace(/\s+/g, " ").trim();
    if (!cleaned) {
      throw new Error("Memory bullet text cannot be empty.");
    }
    const sections = parseBrainMarkdown(this.readBrain());
    const list = sections[section];
    if (!list || index < 0 || index >= list.length) {
      throw new Error(`Memory bullet not found at ${section}[${index}]`);
    }

    const oldRaw = list[index];
    const parsed = parseMemoryBullet(oldRaw, section, index);
    const updated: MemoryBullet = {
      ...parsed,
      text: cleaned,
      origin: "user_explicit",
      createdDate: todayIsoDate(now),
      expires: parsed.pinned ? "never" : addDaysIso(90, now),
    };
    list[index] = serializeMemoryBullet(updated);

    const agentDir = this.getAgentDir();
    fs.mkdirSync(agentDir, { recursive: true });
    const { markdown, archived } = renderBrainMarkdown(sections, now);
    fs.writeFileSync(this.getBrainPath(), markdown, "utf8");
    this.appendArchiveLines([
      `${oldRaw} (edited ${todayIsoDate(now)} | origin:user_explicit)`,
      ...archived,
    ]);
    this.recordMemoryAudit({
      ts: now.toISOString(),
      action: "edit",
      section,
      origin: "user_explicit",
      previousText: parsed.text,
      newText: cleaned,
      ...(parsed.sourceNote ? { sourceNote: parsed.sourceNote } : {}),
    });

    await this.maybeGitCommit("gravity: edit memory bullet (user_explicit)");
    return { ...updated, raw: list[index] };
  }

  async deleteMemoryBullet(
    section: MemorySectionKey,
    index: number,
    now = new Date()
  ): Promise<void> {
    const sections = parseBrainMarkdown(this.readBrain());
    const list = sections[section];
    if (!list || index < 0 || index >= list.length) {
      throw new Error(`Memory bullet not found at ${section}[${index}]`);
    }

    const [removedRaw] = list.splice(index, 1);
    const parsed = parseMemoryBullet(removedRaw, section, index);

    const agentDir = this.getAgentDir();
    fs.mkdirSync(agentDir, { recursive: true });
    const { markdown, archived } = renderBrainMarkdown(sections, now);
    fs.writeFileSync(this.getBrainPath(), markdown, "utf8");
    this.appendArchiveLines([
      `${removedRaw} (deleted ${todayIsoDate(now)} | origin:user_explicit)`,
      ...archived,
    ]);
    this.recordMemoryAudit({
      ts: now.toISOString(),
      action: "delete",
      section,
      origin: "user_explicit",
      previousText: parsed.text,
      ...(parsed.sourceNote ? { sourceNote: parsed.sourceNote } : {}),
    });

    await this.maybeGitCommit("gravity: delete memory bullet (user_explicit)");
  }

  async togglePinMemoryBullet(
    section: MemorySectionKey,
    index: number,
    now = new Date()
  ): Promise<MemoryBullet> {
    const sections = parseBrainMarkdown(this.readBrain());
    const list = sections[section];
    if (!list || index < 0 || index >= list.length) {
      throw new Error(`Memory bullet not found at ${section}[${index}]`);
    }

    const parsed = parseMemoryBullet(list[index], section, index);
    const nextPinned = !parsed.pinned;
    const updated: MemoryBullet = {
      ...parsed,
      pinned: nextPinned,
      expires: nextPinned ? "never" : addDaysIso(90, now),
      origin: "user_explicit",
    };
    list[index] = serializeMemoryBullet(updated);

    const agentDir = this.getAgentDir();
    fs.mkdirSync(agentDir, { recursive: true });
    const { markdown, archived } = renderBrainMarkdown(sections, now);
    fs.writeFileSync(this.getBrainPath(), markdown, "utf8");
    this.appendArchiveLines(archived);
    this.recordMemoryAudit({
      ts: now.toISOString(),
      action: nextPinned ? "pin" : "unpin",
      section,
      origin: "user_explicit",
      newText: parsed.text,
      ...(parsed.sourceNote ? { sourceNote: parsed.sourceNote } : {}),
    });

    await this.maybeGitCommit(
      nextPinned ? "gravity: pin memory bullet" : "gravity: unpin memory bullet"
    );
    return { ...updated, raw: list[index] };
  }

  /**
   * Explicitly teaches Gravity an "Always do this" or "Never do this" preference
   * from user-selected text, stored with `origin:user_explicit`.
   */
  async teachRule(
    rawText: string,
    polarity: "always" | "never",
    options?: { sourceNote?: string; pinned?: boolean; now?: Date }
  ): Promise<MemoryBullet> {
    const cleaned = rawText.replace(/\s+/g, " ").trim();
    if (!cleaned) {
      throw new Error("Rule text cannot be empty.");
    }
    const now = options?.now ?? new Date();
    const prefix = polarity === "always" ? "Always" : "Never";
    const alreadyPrefixed = new RegExp(`^${prefix}\\b`, "i").test(cleaned);
    const ruleText = alreadyPrefixed ? cleaned : `${prefix}: ${cleaned}`;

    const update: MemoryUpdate = {
      action: "accept",
      section: "user_model",
      text: ruleText,
      origin: "user_explicit",
      ...(options?.sourceNote ? { sourceNote: options.sourceNote } : {}),
      ...(options?.pinned ? { pinned: true } : {}),
    };

    const agentDir = this.getAgentDir();
    fs.mkdirSync(agentDir, { recursive: true });
    const existing = this.readBrain();
    const { markdown, archived } = applyMemoryUpdatesToMarkdown(existing, [update], now);
    fs.writeFileSync(this.getBrainPath(), markdown, "utf8");
    this.appendArchiveLines(archived);

    this.recordMemoryAudit({
      ts: now.toISOString(),
      action: "teach",
      section: "user_model",
      origin: "user_explicit",
      newText: ruleText,
      ...(options?.sourceNote ? { sourceNote: options.sourceNote } : {}),
    });

    await this.maybeGitCommit(`gravity: teach ${polarity} rule (user_explicit)`);
    const bullets = this.listMemoryBullets().filter((b) => b.section === "user_model");
    return (
      bullets[bullets.length - 1] ?? {
        section: "user_model",
        index: 0,
        raw: formatMemoryBullet(update, now),
        text: ruleText,
        createdDate: todayIsoDate(now),
        origin: "user_explicit",
        expires: options?.pinned ? "never" : addDaysIso(90, now),
        pinned: Boolean(options?.pinned),
        contested: false,
        ...(options?.sourceNote ? { sourceNote: options.sourceNote } : {}),
      }
    );
  }

  /** Lazily writes `_gravity/brain.md` only when actual learning occurs. */
  async applyMemoryUpdates(updates: MemoryUpdate[]): Promise<void> {
    if (updates.length === 0) return;

    const agentDir = this.getAgentDir();
    fs.mkdirSync(agentDir, { recursive: true });

    const existing = this.readBrain();
    const { markdown, archived } = applyMemoryUpdatesToMarkdown(existing, updates);
    fs.writeFileSync(this.getBrainPath(), markdown, "utf8");

    if (archived.length > 0) {
      const archivePath = path.join(agentDir, "archive.md");
      const prefix = fs.existsSync(archivePath) ? "" : "# Gravity Memory Archive\n\n";
      fs.appendFileSync(archivePath, prefix + archived.join("\n") + "\n", "utf8");
    }

    await this.maybeGitCommit("gravity: update brain memory");
  }

  async recordFeedback(record: FeedbackRecord): Promise<void> {
    // 1. Always log structured feedback to hidden state for evolution cycles.
    const feedbackJsonl = path.join(this.getStateDir(), "feedback.jsonl");
    fs.appendFileSync(feedbackJsonl, JSON.stringify(record) + "\n", "utf8");

    // 2. Lazily mirror a crisp bullet into `_gravity/brain.md` under Recent Feedback.
    const agentDir = this.getAgentDir();
    fs.mkdirSync(agentDir, { recursive: true });

    const sections = parseBrainMarkdown(this.readBrain());
    const tag = record.outcome.toUpperCase();
    const reasonPart = record.reason ? ` — reason: ${record.reason}` : "";
    const bullet = `- [${record.ts.slice(0, 10)}] [${tag}] ${record.proposalType} on [[${record.targetPath.replace(/\.md$/i, "")}]]: ${record.title}${reasonPart}`;
    sections.recent_feedback.push(bullet);

    const { markdown, archived } = renderBrainMarkdown(sections);
    fs.writeFileSync(this.getBrainPath(), markdown, "utf8");
    if (archived.length > 0) {
      const archivePath = path.join(agentDir, "archive.md");
      const prefix = fs.existsSync(archivePath) ? "" : "# Gravity Memory Archive\n\n";
      fs.appendFileSync(archivePath, prefix + archived.join("\n") + "\n", "utf8");
    }

    await this.maybeGitCommit(`gravity: record ${record.outcome} feedback`);
  }

  readRecentFeedback(limit = 30): FeedbackRecord[] {
    const feedbackJsonl = path.join(this.getStateDir(), "feedback.jsonl");
    if (!fs.existsSync(feedbackJsonl)) return [];
    const lines = fs
      .readFileSync(feedbackJsonl, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    const records: FeedbackRecord[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        records.push(JSON.parse(line) as FeedbackRecord);
      } catch {
        // skip malformed line
      }
    }
    return records;
  }

  async saveDigest(digestMarkdown: string, now = new Date()): Promise<string> {
    const folder = this.getSettings().agentFolder || "_gravity";
    const digestsDir = path.join(this.getAgentDir(), "digests");
    fs.mkdirSync(digestsDir, { recursive: true });

    const dateStr = todayIsoDate(now);
    const filename = `${dateStr}.md`;
    const fullPath = path.join(digestsDir, filename);
    const timestamp = now.toISOString().slice(11, 16);
    const entry = `\n## Synthesis (${timestamp} UTC)\n\n${digestMarkdown.trim()}\n`;

    if (fs.existsSync(fullPath)) {
      fs.appendFileSync(fullPath, entry, "utf8");
    } else {
      fs.writeFileSync(fullPath, `# Gravity Digest — ${dateStr}\n${entry}`, "utf8");
    }

    await this.maybeGitCommit(`gravity: save digest ${dateStr}`);
    return `${folder}/digests/${filename}`;
  }

  private async maybeGitCommit(message: string): Promise<void> {
    if (!this.getSettings().enableGitVersioning) return;
    const agentDir = this.getAgentDir();
    if (!fs.existsSync(path.join(agentDir, ".git"))) return;
    try {
      await execFileAsync("git", ["add", "-A"], { cwd: agentDir });
      await execFileAsync("git", ["commit", "-m", message], { cwd: agentDir });
    } catch {
      // Ignore nothing-to-commit or missing git user config
    }
  }
}
