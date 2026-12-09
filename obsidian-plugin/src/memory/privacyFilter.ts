export interface ExclusionDecision {
  excluded: boolean;
  reason?: string;
}

export function normalizeFolderPrefix(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
}

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, "").toLowerCase();
}

export function isPathExcludedByFolder(
  vaultPath: string,
  ignoredFolders: string[]
): boolean {
  const normalized = vaultPath.replace(/\\/g, "/").replace(/^\/+/, "");
  return ignoredFolders.some((prefix) => {
    const clean = normalizeFolderPrefix(prefix);
    if (!clean) return false;
    return normalized === clean || normalized.startsWith(`${clean}/`);
  });
}

export function isNoteExcludedByTag(
  noteTags: string[],
  ignoredTags: string[]
): string | null {
  const blocked = ignoredTags.map(normalizeTag).filter(Boolean);
  if (blocked.length === 0 || noteTags.length === 0) return null;

  for (const rawTag of noteTags) {
    const tag = normalizeTag(rawTag);
    if (!tag) continue;
    for (const pattern of blocked) {
      if (tag === pattern || tag.startsWith(`${pattern}/`)) {
        return `#${pattern}`;
      }
    }
  }
  return null;
}

/**
 * Extracts tags from YAML frontmatter (`tags:` / `tag:`) and inline `#tags`
 * while ignoring fenced code blocks and inline code spans.
 */
export function extractTagsFromMarkdown(content: string): string[] {
  const found = new Set<string>();
  let body = content;

  // 1. Parse YAML frontmatter tags
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = content.slice(fmMatch[0].length);
    const lines = fm.split(/\r?\n/);
    let inTagsList = false;
    for (const line of lines) {
      const keyMatch = line.match(/^(tags?)\s*:\s*(.*)$/i);
      if (keyMatch) {
        const rest = keyMatch[2].trim();
        if (!rest) {
          inTagsList = true;
          continue;
        }
        inTagsList = false;
        const unwrapped = rest.replace(/^\[|\]$/g, "");
        for (const item of unwrapped.split(/[,\s]+/)) {
          const clean = normalizeTag(item.replace(/^["']|["']$/g, ""));
          if (clean) found.add(clean);
        }
        continue;
      }
      if (inTagsList) {
        const bulletMatch = line.match(/^\s*-\s*(.+)$/);
        if (bulletMatch) {
          const clean = normalizeTag(bulletMatch[1].replace(/^["']|["']$/g, ""));
          if (clean) found.add(clean);
        } else if (line.trim() !== "") {
          inTagsList = false;
        }
      }
    }
  }

  // 2. Strip fenced code blocks and inline code, then match inline #tags
  const stripped = body
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]+`/g, "");
  const inlineRe = /(^|[\s([{"'])#([a-zA-Z0-9_/-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = inlineRe.exec(stripped)) !== null) {
    const clean = normalizeTag(match[2]);
    // Ignore pure numeric fragments like #123
    if (clean && !/^\d+$/.test(clean)) {
      found.add(clean);
    }
  }

  return [...found];
}

export function evaluateNoteExclusion(params: {
  path: string;
  tags: string[];
  ignoredFolders: string[];
  ignoredTags: string[];
}): ExclusionDecision {
  if (isPathExcludedByFolder(params.path, params.ignoredFolders)) {
    return { excluded: true, reason: "ignored folder" };
  }
  const matchedTag = isNoteExcludedByTag(params.tags, params.ignoredTags);
  if (matchedTag) {
    return { excluded: true, reason: `excluded tag ${matchedTag}` };
  }
  return { excluded: false };
}
