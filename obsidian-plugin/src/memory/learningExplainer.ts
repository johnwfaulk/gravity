import type { Proposal, ProposalType } from "../types";

const DEFAULT_EXPLANATIONS: Record<ProposalType, string> = {
  "add-links":
    "Adding [[wikilinks]] connects related ideas so Obsidian's Backlinks pane and Graph View automatically surface this note whenever you visit the linked topics.",
  "update-frontmatter":
    "Frontmatter properties store structured metadata at the top of a note so Obsidian Search, Properties, and Bases can filter and group your notes cleanly.",
  "append-section":
    "Appending a structured section keeps new context or links at the bottom of your note without disturbing what you already wrote.",
  "replace-text":
    "Turning a plain-text mention into an inline [[wikilink]] or cleaner phrase lets you jump straight to the referenced note while reading.",
  "create-folder-and-move":
    "Grouping a cluster of related notes into a folder keeps your file explorer tidy, and Obsidian automatically rewrites every [[wikilink]] when moving files.",
  "create-moc":
    "A Map of Content (MOC) acts as a lightweight index note linking related topics together without locking notes into rigid nested folders.",
  "create-template":
    "Templates save a repeatable note layout under Templates/ so you can start new notes of this kind in one click with consistent structure.",
  "update-playbook":
    "A playbook captures a repeatable workflow in _gravity/playbooks/ so Gravity follows your preferred conventions consistently in future sessions.",
  "connect-orphan":
    "Connecting an orphan note with [[wikilinks]] brings an isolated note back into your knowledge graph so it is easy to rediscover later.",
  "merge-or-link-duplicate":
    "Cross-linking or reviewing overlapping notes prevents your knowledge from splitting across copies while letting you decide manually what to keep.",
  "review-stale":
    "Refreshing an older note that active notes still link to keeps your evergreen reference pages accurate and trustworthy.",
};

/**
 * Returns a single-sentence, plain-language explanation of why a proposal helps,
 * written for someone learning Obsidian.
 */
export function getLearningExplanation(
  proposal: Pick<Proposal, "type" | "learningExplanation">
): string {
  const custom = proposal.learningExplanation?.trim();
  if (custom) {
    return custom;
  }
  return (
    DEFAULT_EXPLANATIONS[proposal.type] ??
    "This change keeps your Obsidian vault easier to navigate and connect over time."
  );
}
