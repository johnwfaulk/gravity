import { describe, expect, it } from "vitest";
import {
  evaluateNoteExclusion,
  extractTagsFromMarkdown,
  isNoteExcludedByTag,
  isPathExcludedByFolder,
} from "../src/memory/privacyFilter";

describe("privacyFilter", () => {
  it("matches ignored folders cleanly including nested paths", () => {
    expect(isPathExcludedByFolder("Private/Journal.md", ["Private"])).toBe(true);
    expect(isPathExcludedByFolder("Private/2026/Dec.md", ["/Private/"])).toBe(true);
    expect(isPathExcludedByFolder("PrivateNotes.md", ["Private"])).toBe(false);
    expect(isPathExcludedByFolder("_gravity/brain.md", [".obsidian", "_gravity"])).toBe(true);
  });

  it("extracts frontmatter and inline tags while ignoring code blocks", () => {
    const md = [
      "---",
      "title: Secret",
      "tags:",
      "  - private/journal",
      "  - personal",
      "---",
      "Body text with #work and #coffee/espresso.",
      "```md",
      "#not-a-tag",
      "```",
      "Inline `#also-not-a-tag` and #123.",
    ].join("\n");

    const tags = extractTagsFromMarkdown(md);
    expect(tags).toEqual(
      expect.arrayContaining(["private/journal", "personal", "work", "coffee/espresso"])
    );
    expect(tags).not.toContain("not-a-tag");
    expect(tags).not.toContain("also-not-a-tag");
    expect(tags).not.toContain("123");
  });

  it("excludes notes by exact or parent tag and reports clear reason", () => {
    expect(isNoteExcludedByTag(["#private/diary"], ["#private"])).toBe("#private");
    expect(isNoteExcludedByTag(["public"], ["#private"])).toBeNull();

    const byTag = evaluateNoteExclusion({
      path: "Diary.md",
      tags: ["private/2026"],
      ignoredFolders: [".obsidian"],
      ignoredTags: ["#private"],
    });
    expect(byTag).toEqual({ excluded: true, reason: "excluded tag #private" });

    const byFolder = evaluateNoteExclusion({
      path: "VaultPrivate/Tax.md",
      tags: [],
      ignoredFolders: ["VaultPrivate"],
      ignoredTags: ["#private"],
    });
    expect(byFolder).toEqual({ excluded: true, reason: "ignored folder" });

    const allowed = evaluateNoteExclusion({
      path: "Ideas/Espresso.md",
      tags: ["coffee"],
      ignoredFolders: ["VaultPrivate"],
      ignoredTags: ["#private"],
    });
    expect(allowed).toEqual({ excluded: false });
  });
});
