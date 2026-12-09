import path from "node:path";

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".avif",
  ".tiff",
]);

const ATTACHMENT_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ".pdf",
  ".mp3",
  ".wav",
  ".m4a",
  ".ogg",
  ".mp4",
  ".mov",
  ".webm",
  ".csv",
  ".xlsx",
  ".docx",
  ".zip",
  ".canvas",
  ".excalidraw",
]);

export interface ParsedReferences {
  noteLinks: string[];
  noteEmbeds: string[];
  attachments: Array<{ ref: string; isEmbed: boolean; isImage: boolean; isRelative: boolean }>;
}

export interface AttachmentReference {
  rawRef: string;
  resolvedPath: string;
  isImage: boolean;
  isEmbed: boolean;
  isCoLocated: boolean;
  sharedWithOtherNotes: string[];
  suggestedDestinationPath: string;
}

export interface MoveImpactReport {
  targetPath: string;
  destinationPath: string;
  inboundLinks: string[];
  inboundEmbeds: string[];
  attachments: AttachmentReference[];
  warnings: string[];
}

function stripCodeBlocks(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]+`/g, "");
}

function cleanTargetRef(raw: string): string {
  // Strip alias `|...` and heading/block `#...`
  const noAlias = raw.split("|")[0] ?? "";
  const noAnchor = noAlias.split("#")[0] ?? "";
  return noAnchor.trim().replace(/^<|>$/g, "");
}

function isExternalUrl(ref: string): boolean {
  return /^(https?:|mailto:|obsidian:|data:|tel:)/i.test(ref);
}

function getExtension(ref: string): string {
  const clean = ref.split("?")[0] ?? ref;
  const ext = path.posix.extname(clean).toLowerCase();
  return ext;
}

export function extractReferencesFromMarkdown(content: string): ParsedReferences {
  const cleaned = stripCodeBlocks(content);
  const noteLinks: string[] = [];
  const noteEmbeds: string[] = [];
  const attachments: ParsedReferences["attachments"] = [];

  // 1. Wikilinks and wiki embeds: [[target]] and ![[target]]
  const wikiRe = /(!?)\[\[([^\]]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = wikiRe.exec(cleaned)) !== null) {
    const isEmbed = match[1] === "!";
    const ref = cleanTargetRef(match[2]);
    if (!ref || isExternalUrl(ref)) continue;

    const ext = getExtension(ref);
    if (ext && ext !== ".md" && ATTACHMENT_EXTENSIONS.has(ext)) {
      attachments.push({
        ref,
        isEmbed,
        isImage: IMAGE_EXTENSIONS.has(ext),
        isRelative: ref.startsWith("./") || ref.startsWith("../"),
      });
    } else {
      if (isEmbed) {
        noteEmbeds.push(ref);
      } else {
        noteLinks.push(ref);
      }
    }
  }

  // 2. Markdown links and embeds: [text](path) and ![alt](path)
  const mdRe = /(!?)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  while ((match = mdRe.exec(cleaned)) !== null) {
    const isEmbed = match[1] === "!";
    const rawHref = match[2];
    let decoded = rawHref;
    try {
      decoded = decodeURIComponent(rawHref);
    } catch {
      // keep raw
    }
    const ref = cleanTargetRef(decoded);
    if (!ref || isExternalUrl(ref) || ref.startsWith("#")) continue;

    const ext = getExtension(ref);
    if (ext && ext !== ".md" && ATTACHMENT_EXTENSIONS.has(ext)) {
      attachments.push({
        ref,
        isEmbed,
        isImage: IMAGE_EXTENSIONS.has(ext),
        isRelative: ref.startsWith("./") || ref.startsWith("../") || !ref.includes("/"),
      });
    } else if (!ext || ext === ".md") {
      if (isEmbed) {
        noteEmbeds.push(ref);
      } else {
        noteLinks.push(ref);
      }
    }
  }

  return { noteLinks, noteEmbeds, attachments };
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+/, "");
}

function stripMdExt(p: string): string {
  return p.replace(/\.md$/i, "");
}

function matchesTargetNote(ref: string, sourceNotePath: string, targetPath: string): boolean {
  const normTarget = normalizePath(targetPath);
  const normTargetNoExt = stripMdExt(normTarget).toLowerCase();
  const targetBase = path.posix.basename(normTargetNoExt).toLowerCase();

  let normRef = normalizePath(ref);
  if (ref.startsWith("./") || ref.startsWith("../")) {
    const sourceDir = path.posix.dirname(normalizePath(sourceNotePath));
    normRef = normalizePath(path.posix.normalize(path.posix.join(sourceDir === "." ? "" : sourceDir, ref)));
  }
  const normRefNoExt = stripMdExt(normRef).toLowerCase();

  if (normRefNoExt === normTargetNoExt) return true;
  // Obsidian shortest-path wikilink match by basename when ref has no slash
  if (!normRefNoExt.includes("/") && normRefNoExt === targetBase) return true;
  return false;
}

function resolveAttachmentPath(
  ref: string,
  sourceNotePath: string,
  allVaultPaths: string[]
): string {
  const sourceDir = path.posix.dirname(normalizePath(sourceNotePath));
  const candidates: string[] = [];

  if (ref.startsWith("./") || ref.startsWith("../")) {
    candidates.push(
      normalizePath(path.posix.normalize(path.posix.join(sourceDir === "." ? "" : sourceDir, ref)))
    );
  } else {
    if (sourceDir && sourceDir !== ".") {
      candidates.push(normalizePath(path.posix.join(sourceDir, ref)));
    }
    candidates.push(normalizePath(ref));
  }

  const lowerMap = new Map<string, string>();
  for (const p of allVaultPaths) {
    lowerMap.set(normalizePath(p).toLowerCase(), normalizePath(p));
  }

  for (const cand of candidates) {
    const hit = lowerMap.get(cand.toLowerCase());
    if (hit) return hit;
  }

  // Fallback: basename match across vault (Obsidian shortest-link resolution)
  const wantedBase = path.posix.basename(ref).toLowerCase();
  for (const p of allVaultPaths) {
    if (path.posix.basename(p).toLowerCase() === wantedBase) {
      return normalizePath(p);
    }
  }

  return candidates[0] ?? normalizePath(ref);
}

export function computeMoveImpact(params: {
  targetPath: string;
  destinationPath: string;
  vaultNotes: Array<{ path: string; content: string }>;
  allVaultPaths?: string[];
  resolvedLinks?: Record<string, Record<string, number>>;
}): MoveImpactReport {
  const normTarget = normalizePath(params.targetPath);
  const normDest = normalizePath(params.destinationPath);
  const allVaultPaths = params.allVaultPaths ?? params.vaultNotes.map((n) => n.path);

  const inboundLinksSet = new Set<string>();
  const inboundEmbedsSet = new Set<string>();

  // 1. Use Obsidian's resolvedLinks cache when provided
  if (params.resolvedLinks) {
    for (const [sourcePath, targets] of Object.entries(params.resolvedLinks)) {
      if (normalizePath(sourcePath) === normTarget) continue;
      if (targets && targets[normTarget] && targets[normTarget] > 0) {
        inboundLinksSet.add(normalizePath(sourcePath));
      }
    }
  }

  // 2. Scan note contents for inbound links, inbound embeds, and shared attachment usage
  let targetContent = "";
  const noteAttachmentRefs = new Map<string, Set<string>>();

  for (const note of params.vaultNotes) {
    const normNotePath = normalizePath(note.path);
    const refs = extractReferencesFromMarkdown(note.content);

    if (normNotePath === normTarget) {
      targetContent = note.content;
      continue;
    }

    for (const embed of refs.noteEmbeds) {
      if (matchesTargetNote(embed, normNotePath, normTarget)) {
        inboundEmbedsSet.add(normNotePath);
      }
    }
    for (const link of refs.noteLinks) {
      if (matchesTargetNote(link, normNotePath, normTarget)) {
        inboundLinksSet.add(normNotePath);
      }
    }

    for (const att of refs.attachments) {
      const resolved = resolveAttachmentPath(att.ref, normNotePath, allVaultPaths);
      let holders = noteAttachmentRefs.get(resolved);
      if (!holders) {
        holders = new Set<string>();
        noteAttachmentRefs.set(resolved, holders);
      }
      holders.add(normNotePath);
    }
  }

  // 3. Inspect attachments & embedded images inside the moving note
  const targetRefs = extractReferencesFromMarkdown(targetContent);
  const targetDir = path.posix.dirname(normTarget);
  const destDir = path.posix.dirname(normDest);
  const seenAttachments = new Set<string>();
  const attachments: AttachmentReference[] = [];
  const warnings: string[] = [];

  for (const att of targetRefs.attachments) {
    const resolved = resolveAttachmentPath(att.ref, normTarget, allVaultPaths);
    if (seenAttachments.has(resolved)) continue;
    seenAttachments.add(resolved);

    const attDir = path.posix.dirname(resolved);
    const isCoLocated = attDir === targetDir;
    const sharedWithOtherNotes = [...(noteAttachmentRefs.get(resolved) ?? [])].sort();
    const attBase = path.posix.basename(resolved);
    const suggestedDestinationPath =
      destDir && destDir !== "." ? `${destDir}/${attBase}` : attBase;

    attachments.push({
      rawRef: att.ref,
      resolvedPath: resolved,
      isImage: att.isImage,
      isEmbed: att.isEmbed,
      isCoLocated,
      sharedWithOtherNotes,
      suggestedDestinationPath,
    });

    if (att.isRelative && !isCoLocated) {
      warnings.push(
        `Relative attachment reference "${att.ref}" resolves to "${resolved}"; Obsidian's fileManager.renameFile will rewrite links on move.`
      );
    }
    if (sharedWithOtherNotes.length > 0) {
      warnings.push(
        `Attachment "${resolved}" is also referenced by ${sharedWithOtherNotes.length} other note(s) (${sharedWithOtherNotes.slice(0, 3).join(", ")}); keeping it in place is safest unless you want all links updated.`
      );
    }
  }

  return {
    targetPath: normTarget,
    destinationPath: normDest,
    inboundLinks: [...inboundLinksSet].sort(),
    inboundEmbeds: [...inboundEmbedsSet].sort(),
    attachments,
    warnings,
  };
}
