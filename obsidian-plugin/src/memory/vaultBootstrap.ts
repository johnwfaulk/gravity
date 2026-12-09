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
} from "../types";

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

export function renderBrainMarkdown(sections: BrainSectionMap): {
  markdown: string;
  archived: string[];
} {
  const archived: string[] = [];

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

  // Enforce strict <= 2,500 char core budget by archiving oldest bullets first.
  let markdown = render();
  const pruneOrder: Array<keyof BrainSectionMap> = [
    "recent_feedback",
    "active_focus",
    "emerging_taxonomy",
    "user_model",
  ];

  while (markdown.length > BRAIN_CHAR_BUDGET) {
    let pruned = false;
    for (const key of pruneOrder) {
      if (sections[key].length > 1) {
        const oldest = sections[key].shift();
        if (oldest) {
          archived.push(`${oldest} (archived from ${key})`);
          pruned = true;
          break;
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

  const rendered = renderBrainMarkdown(sections);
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
