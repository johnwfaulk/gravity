import path from "node:path";
import type { Proposal } from "../types";
import { extractReferencesFromMarkdown } from "./moveImpact";
import { extractTagsFromMarkdown } from "./privacyFilter";

export interface VaultNoteSnapshot {
  path: string;
  content: string;
  mtimeMs: number;
  tags?: string[];
}

export interface LinkGraph {
  outbound: Map<string, Set<string>>;
  inbound: Map<string, Set<string>>;
}

export interface OrphanNoteInfo {
  path: string;
  suggestedTargets: Array<{ path: string; score: number; sharedTerms: string[] }>;
  sharedTags: string[];
}

export interface DuplicatePairInfo {
  primaryPath: string;
  secondaryPath: string;
  similarity: number;
  titleSimilarity: number;
  sharedTerms: string[];
  recommendation: "merge-review" | "cross-link";
}

export interface StaleNoteInfo {
  path: string;
  daysUntouched: number;
  linkingActiveNotes: string[];
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "were", "been",
  "they", "their", "what", "when", "where", "which", "while", "about", "into",
  "your", "more", "some", "than", "then", "them", "these", "those", "will",
  "would", "could", "should", "also", "just", "like", "make", "only", "over",
  "such", "very", "here", "there", "note", "notes", "related", "todo", "date",
  "title", "tags", "true", "false", "null", "http", "https", "www", "com",
]);

export function noteBasename(vaultPath: string): string {
  return path.posix.basename(vaultPath).replace(/\.md$/i, "");
}

function stripFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

export function tokenizeText(text: string): Set<string> {
  const tokens = new Set<string>();
  const words = text
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/);
  for (const w of words) {
    const clean = w.replace(/^-+|-+$/g, "");
    if (clean.length >= 3 && !STOPWORDS.has(clean) && !/^\d+$/.test(clean)) {
      tokens.add(clean);
    }
  }
  return tokens;
}

export function getNoteTokens(note: VaultNoteSnapshot): Set<string> {
  const body = stripFrontmatter(note.content);
  const title = noteBasename(note.path);
  const tags = note.tags ?? extractTagsFromMarkdown(note.content);
  const tokens = tokenizeText(`${title} ${title} ${body}`);
  for (const t of tags) {
    for (const part of t.toLowerCase().replace(/^#+/, "").split("/")) {
      if (part.length >= 2) tokens.add(part);
    }
  }
  return tokens;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): {
  score: number;
  shared: string[];
} {
  if (a.size === 0 || b.size === 0) return { score: 0, shared: [] };
  const shared: string[] = [];
  const smaller = a.size <= b.size ? a : b;
  const larger = a.size <= b.size ? b : a;
  for (const item of smaller) {
    if (larger.has(item)) shared.push(item);
  }
  const unionSize = a.size + b.size - shared.length;
  return {
    score: unionSize > 0 ? shared.length / unionSize : 0,
    shared: shared.sort(),
  };
}

export function buildLinkGraph(notes: VaultNoteSnapshot[]): LinkGraph {
  const outbound = new Map<string, Set<string>>();
  const inbound = new Map<string, Set<string>>();

  // Index notes by normalized full path (without .md) and by basename
  const byPathNoExt = new Map<string, string>();
  const byBasename = new Map<string, string[]>();

  for (const note of notes) {
    outbound.set(note.path, new Set());
    inbound.set(note.path, new Set());
    const noExt = note.path.replace(/\.md$/i, "").toLowerCase();
    byPathNoExt.set(noExt, note.path);
    const base = noteBasename(note.path).toLowerCase();
    const list = byBasename.get(base) ?? [];
    list.push(note.path);
    byBasename.set(base, list);
  }

  for (const note of notes) {
    const refs = extractReferencesFromMarkdown(note.content);
    const allRefs = [...refs.noteLinks, ...refs.noteEmbeds];
    for (const rawRef of allRefs) {
      let ref = rawRef.replace(/\\/g, "/").replace(/^\/+/, "");
      if (ref.startsWith("./") || ref.startsWith("../")) {
        const dir = path.posix.dirname(note.path);
        ref = path.posix.normalize(path.posix.join(dir === "." ? "" : dir, ref));
      }
      const noExt = ref.replace(/\.md$/i, "").toLowerCase();
      let resolved = byPathNoExt.get(noExt);
      if (!resolved && !noExt.includes("/")) {
        const matches = byBasename.get(noExt);
        if (matches && matches.length > 0) {
          resolved = matches[0];
        }
      }
      if (resolved && resolved !== note.path) {
        outbound.get(note.path)!.add(resolved);
        inbound.get(resolved)!.add(note.path);
      }
    }
  }

  return { outbound, inbound };
}

/**
 * Identifies orphan notes (0 inbound links and 0 outbound links) and ranks
 * local candidate links using token/tag overlap.
 */
export function findOrphanNotes(notes: VaultNoteSnapshot[]): OrphanNoteInfo[] {
  const graph = buildLinkGraph(notes);
  const tokensByPath = new Map<string, Set<string>>();
  const tagsByPath = new Map<string, string[]>();

  for (const note of notes) {
    tokensByPath.set(note.path, getNoteTokens(note));
    tagsByPath.set(note.path, note.tags ?? extractTagsFromMarkdown(note.content));
  }

  const orphans: OrphanNoteInfo[] = [];

  for (const note of notes) {
    const inCount = graph.inbound.get(note.path)?.size ?? 0;
    const outCount = graph.outbound.get(note.path)?.size ?? 0;
    if (inCount > 0 || outCount > 0) continue;

    const myTokens = tokensByPath.get(note.path)!;
    const myTags = new Set((tagsByPath.get(note.path) ?? []).map((t) => t.toLowerCase()));
    const candidates: Array<{ path: string; score: number; sharedTerms: string[] }> = [];

    for (const other of notes) {
      if (other.path === note.path) continue;
      const otherTokens = tokensByPath.get(other.path)!;
      const { score, shared } = jaccardSimilarity(myTokens, otherTokens);
      const otherTags = tagsByPath.get(other.path) ?? [];
      const tagOverlap = otherTags.filter((t) => myTags.has(t.toLowerCase())).length;
      const combined = Math.min(1, score + tagOverlap * 0.15);
      if (combined >= 0.12 && (shared.length >= 2 || tagOverlap >= 1)) {
        candidates.push({
          path: other.path,
          score: Math.round(combined * 100) / 100,
          sharedTerms: shared.slice(0, 5),
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    orphans.push({
      path: note.path,
      suggestedTargets: candidates.slice(0, 3),
      sharedTags: [...myTags],
    });
  }

  return orphans;
}

/**
 * Generates reviewable proposals for orphan notes:
 * - Proposes `connect-orphan` (`append` links) when strong candidate matches exist.
 * - Proposes `create-moc` when 3+ orphans share a common tag/theme.
 */
export function buildOrphanProposals(
  notes: VaultNoteSnapshot[],
  options?: { maxProposals?: number }
): Array<Omit<Proposal, "status" | "createdAt">> {
  const maxProposals = options?.maxProposals ?? 5;
  const orphans = findOrphanNotes(notes);
  if (orphans.length === 0) return [];

  const proposals: Array<Omit<Proposal, "status" | "createdAt">> = [];

  // 1. Check if 3+ orphans share a common tag -> propose a lightweight MOC
  const orphansByTag = new Map<string, OrphanNoteInfo[]>();
  for (const orphan of orphans) {
    for (const tag of orphan.sharedTags) {
      const clean = tag.replace(/^#+/, "");
      if (!clean) continue;
      const group = orphansByTag.get(clean) ?? [];
      group.push(orphan);
      orphansByTag.set(clean, group);
    }
  }

  const coveredByMoc = new Set<string>();
  for (const [tag, group] of orphansByTag.entries()) {
    if (group.length < 3 || proposals.length >= maxProposals) continue;
    const topicTitle = tag
      .split(/[/_-]+/)
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
      .join(" ");
    const mocPath = `${topicTitle} MOC.md`;
    const alreadyExists = notes.some(
      (n) => n.path.toLowerCase() === mocPath.toLowerCase()
    );
    if (alreadyExists) continue;

    const links = group.map((o) => `- [[${noteBasename(o.path)}]]`).join("\n");
    proposals.push({
      id: `orphan-moc-${tag}`,
      type: "create-moc",
      title: `Create ${topicTitle} MOC for ${group.length} orphan notes`,
      rationale: `${group.length} unlinked orphan notes share #${tag}; a Map of Content connects them into your graph without forcing folders.`,
      confidence: 0.84,
      targetPath: mocPath,
      operation: {
        kind: "create",
        content: `Overview hub connecting related #${tag} notes.\n\n## Notes\n${links}\n`,
      },
    });
    for (const o of group) coveredByMoc.add(o.path);
  }

  // 2. For individual orphans with candidate matches, propose `connect-orphan`
  for (const orphan of orphans) {
    if (proposals.length >= maxProposals) break;
    if (coveredByMoc.has(orphan.path)) continue;
    if (orphan.suggestedTargets.length === 0) continue;

    const topTargets = orphan.suggestedTargets;
    const linksBlock =
      "## Related\n" +
      topTargets.map((t) => `- [[${noteBasename(t.path)}]]`).join("\n");
    const termsText = topTargets[0].sharedTerms.slice(0, 3).join(", ");

    proposals.push({
      id: `orphan-link-${noteBasename(orphan.path).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      type: "connect-orphan",
      title: `Connect orphan note "${noteBasename(orphan.path)}"`,
      rationale: `This note has no inbound or outbound links yet. It overlaps with ${topTargets
        .map((t) => `[[${noteBasename(t.path)}]]`)
        .join(", ")}${termsText ? ` (shared topics: ${termsText})` : ""}.`,
      confidence: Math.min(0.92, Math.max(0.76, 0.72 + topTargets[0].score * 0.4)),
      targetPath: orphan.path,
      operation: {
        kind: "append",
        content: linksBlock,
      },
    });
  }

  return proposals;
}

/**
 * Detects duplicate or near-duplicate note pairs using normalized body + title
 * token overlap. Never modifies or auto-merges any note.
 */
export function findNearDuplicatePairs(
  notes: VaultNoteSnapshot[],
  options?: { minSimilarity?: number; maxPairs?: number }
): DuplicatePairInfo[] {
  const minSimilarity = options?.minSimilarity ?? 0.45;
  const maxPairs = options?.maxPairs ?? 5;
  const graph = buildLinkGraph(notes);

  const prepared = notes.map((note) => ({
    note,
    bodyTokens: tokenizeText(stripFrontmatter(note.content)),
    titleTokens: tokenizeText(noteBasename(note.path)),
  }));

  const pairs: DuplicatePairInfo[] = [];

  for (let i = 0; i < prepared.length; i++) {
    const a = prepared[i];
    if (a.bodyTokens.size < 4 && a.titleTokens.size < 2) continue;

    for (let j = i + 1; j < prepared.length; j++) {
      const b = prepared[j];
      if (b.bodyTokens.size < 4 && b.titleTokens.size < 2) continue;

      const bodySim = jaccardSimilarity(a.bodyTokens, b.bodyTokens);
      const titleSim = jaccardSimilarity(a.titleTokens, b.titleTokens);
      const combined = Math.min(
        1,
        Math.max(bodySim.score, bodySim.score * 0.7 + titleSim.score * 0.3)
      );

      if (combined < minSimilarity) continue;

      // Skip moderate near-duplicates that are already cross-linked
      const alreadyLinked =
        graph.outbound.get(a.note.path)?.has(b.note.path) ||
        graph.outbound.get(b.note.path)?.has(a.note.path);
      const recommendation: DuplicatePairInfo["recommendation"] =
        combined >= 0.75 ? "merge-review" : "cross-link";
      if (recommendation === "cross-link" && alreadyLinked) continue;

      const aIsPrimary =
        a.note.content.length >= b.note.content.length
          ? true
          : a.note.mtimeMs > b.note.mtimeMs;
      const primary = aIsPrimary ? a.note : b.note;
      const secondary = aIsPrimary ? b.note : a.note;

      pairs.push({
        primaryPath: primary.path,
        secondaryPath: secondary.path,
        similarity: Math.round(combined * 100) / 100,
        titleSimilarity: Math.round(titleSim.score * 100) / 100,
        sharedTerms: bodySim.shared.slice(0, 6),
        recommendation,
      });
    }
  }

  return pairs
    .sort((x, y) => y.similarity - x.similarity || x.primaryPath.localeCompare(y.primaryPath))
    .slice(0, maxPairs);
}

/**
 * Generates reviewable `merge-or-link-duplicate` proposals for duplicate or
 * near-duplicate notes. Strictly never auto-merges or deletes notes.
 */
export function buildDuplicateProposals(
  notes: VaultNoteSnapshot[],
  options?: { maxProposals?: number; minSimilarity?: number }
): Array<Omit<Proposal, "status" | "createdAt">> {
  const pairs = findNearDuplicatePairs(notes, {
    minSimilarity: options?.minSimilarity,
    maxPairs: options?.maxProposals ?? 5,
  });

  return pairs.map((pair) => {
    const primaryName = noteBasename(pair.primaryPath);
    const secondaryName = noteBasename(pair.secondaryPath);
    const pct = Math.round(pair.similarity * 100);
    const slug = `${primaryName}-${secondaryName}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 48);

    if (pair.recommendation === "merge-review") {
      return {
        id: `dup-merge-${slug}`,
        type: "merge-or-link-duplicate",
        title: `Review duplicate: "${primaryName}" & "${secondaryName}" (${pct}% overlap)`,
        rationale: `"${primaryName}" and "${secondaryName}" share ${pct}% vocabulary overlap (${pair.sharedTerms.slice(0, 4).join(", ")}). Gravity never auto-merges—approving adds a merge-review link so you can consolidate manually.`,
        confidence: Math.min(0.95, Math.max(0.8, pair.similarity)),
        targetPath: pair.primaryPath,
        operation: {
          kind: "append",
          content: `> [!note] Potential duplicate to merge\n> Review [[${secondaryName}]] (${pct}% overlap) and consolidate overlapping sections before archiving the duplicate.`,
        },
      };
    }

    return {
      id: `dup-link-${slug}`,
      type: "merge-or-link-duplicate",
      title: `Cross-link near-duplicate notes "${primaryName}" & "${secondaryName}"`,
      rationale: `"${primaryName}" and "${secondaryName}" have ${pct}% content overlap (${pair.sharedTerms.slice(0, 4).join(", ")}) without linking to each other yet.`,
      confidence: Math.min(0.88, Math.max(0.76, pair.similarity + 0.15)),
      targetPath: pair.primaryPath,
      operation: {
        kind: "append",
        content: `## Related\n- [[${secondaryName}]] (overlapping topic — consider cross-referencing or merging)`,
      },
    };
  });
}

/**
 * Finds notes untouched for at least `staleDays` that are linked from recently
 * active notes (modified within `activeDays`).
 */
export function findStaleLinkedNotes(
  notes: VaultNoteSnapshot[],
  options?: {
    staleDays?: number;
    activeDays?: number;
    nowMs?: number;
    maxResults?: number;
  }
): StaleNoteInfo[] {
  const staleDays = options?.staleDays ?? 90;
  const activeDays = options?.activeDays ?? 14;
  const nowMs = options?.nowMs ?? Date.now();
  const maxResults = options?.maxResults ?? 5;

  const staleCutoffMs = nowMs - staleDays * 86_400_000;
  const activeCutoffMs = nowMs - activeDays * 86_400_000;

  const byPath = new Map<string, VaultNoteSnapshot>();
  for (const n of notes) byPath.set(n.path, n);

  const graph = buildLinkGraph(notes);
  const results: StaleNoteInfo[] = [];

  for (const note of notes) {
    if (note.mtimeMs > staleCutoffMs) continue;
    const inbound = graph.inbound.get(note.path);
    if (!inbound || inbound.size === 0) continue;

    const activeLinkers = [...inbound]
      .filter((srcPath) => {
        const src = byPath.get(srcPath);
        return src !== undefined && src.mtimeMs >= activeCutoffMs;
      })
      .sort();

    if (activeLinkers.length === 0) continue;

    const daysUntouched = Math.floor((nowMs - note.mtimeMs) / 86_400_000);
    results.push({
      path: note.path,
      daysUntouched,
      linkingActiveNotes: activeLinkers,
    });
  }

  return results
    .sort(
      (a, b) =>
        b.linkingActiveNotes.length - a.linkingActiveNotes.length ||
        b.daysUntouched - a.daysUntouched ||
        a.path.localeCompare(b.path)
    )
    .slice(0, maxResults);
}

/**
 * Generates reviewable `review-stale` proposals surfacing long-untouched notes
 * referenced by active notes.
 */
export function buildStaleNoteProposals(
  notes: VaultNoteSnapshot[],
  options?: {
    staleDays?: number;
    activeDays?: number;
    nowMs?: number;
    maxProposals?: number;
  }
): Array<Omit<Proposal, "status" | "createdAt">> {
  const staleNotes = findStaleLinkedNotes(notes, {
    staleDays: options?.staleDays,
    activeDays: options?.activeDays,
    nowMs: options?.nowMs,
    maxResults: options?.maxProposals ?? 5,
  });

  return staleNotes.map((item) => {
    const title = noteBasename(item.path);
    const activeLinks = item.linkingActiveNotes
      .slice(0, 3)
      .map((p) => `[[${noteBasename(p)}]]`)
      .join(", ");
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48);

    return {
      id: `stale-${slug}`,
      type: "review-stale",
      title: `Refresh stale note "${title}" (${item.daysUntouched}d untouched)`,
      rationale: `"${title}" has not been updated in ${item.daysUntouched} days, yet it is still referenced by active note${item.linkingActiveNotes.length === 1 ? "" : "s"} ${activeLinks}.`,
      confidence: Math.min(0.9, 0.76 + item.linkingActiveNotes.length * 0.04),
      targetPath: item.path,
      operation: {
        kind: "append",
        content: `> [!todo] Stale note review\n> Untouched for ${item.daysUntouched} days while linked from ${activeLinks}. Verify details are still accurate or update outdated sections.`,
      },
    };
  });
}
