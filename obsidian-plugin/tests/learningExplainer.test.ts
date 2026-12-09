import { describe, expect, it } from "vitest";
import { getLearningExplanation } from "../src/memory/learningExplainer";
import type { ProposalType } from "../src/types";

const ALL_TYPES: ProposalType[] = [
  "add-links",
  "update-frontmatter",
  "append-section",
  "replace-text",
  "create-folder-and-move",
  "create-moc",
  "create-template",
  "update-playbook",
  "connect-orphan",
  "merge-or-link-duplicate",
  "review-stale",
];

describe("learningExplainer", () => {
  it("provides a one-sentence plain-language explanation for every proposal type", () => {
    for (const type of ALL_TYPES) {
      const explanation = getLearningExplanation({ type });
      expect(explanation.length).toBeGreaterThan(20);
      expect(explanation.endsWith(".")).toBe(true);
      // Single sentence: no multiple sentence breaks
      expect(explanation.split(/[.!?]\s+/).length).toBe(1);
    }
  });

  it("prefers a custom learningExplanation supplied by the model when present", () => {
    const custom = "Linking these two project notes lets Obsidian show them together in Backlinks.";
    expect(
      getLearningExplanation({
        type: "add-links",
        learningExplanation: custom,
      })
    ).toBe(custom);
  });
});
