import { describe, expect, it } from "vitest";
import { computeMoveImpact, extractReferencesFromMarkdown } from "../src/memory/moveImpact";

describe("moveImpact", () => {
  it("extracts note links, embeds, and image/attachment references while ignoring code blocks", () => {
    const md = [
      "See [[Coffee Notes|my notes]] and ![[Brew Chart]]",
      "Image: ![[espresso.png]] and ![diagram](./charts/extraction.svg)",
      "External: [Obsidian](https://obsidian.md)",
      "```md",
      "[[Ignored Link]] ![[ignored.png]]",
      "```",
    ].join("\n");

    const refs = extractReferencesFromMarkdown(md);
    expect(refs.noteLinks).toEqual(["Coffee Notes"]);
    expect(refs.noteEmbeds).toEqual(["Brew Chart"]);
    expect(refs.attachments).toHaveLength(2);
    expect(refs.attachments[0]).toMatchObject({ ref: "espresso.png", isImage: true, isEmbed: true });
    expect(refs.attachments[1]).toMatchObject({
      ref: "./charts/extraction.svg",
      isImage: true,
      isRelative: true,
    });
  });

  it("computes inbound links, inbound embeds, co-located and shared attachments before move", () => {
    const report = computeMoveImpact({
      targetPath: "Espresso.md",
      destinationPath: "Coffee/Espresso.md",
      allVaultPaths: [
        "Espresso.md",
        "Morning Routine.md",
        "Coffee Index.md",
        "Grind Guide.md",
        "shot.png",
        "shared-chart.pdf",
      ],
      vaultNotes: [
        {
          path: "Espresso.md",
          content: "Pulling shots ![[shot.png]] and [[shared-chart.pdf]]",
        },
        {
          path: "Morning Routine.md",
          content: "Start with [[Espresso]] every day.",
        },
        {
          path: "Coffee Index.md",
          content: "Embedded recipe:\n![[Espresso]]",
        },
        {
          path: "Grind Guide.md",
          content: "Reference: [[shared-chart.pdf]]",
        },
      ],
    });

    expect(report.inboundLinks).toEqual(["Morning Routine.md"]);
    expect(report.inboundEmbeds).toEqual(["Coffee Index.md"]);
    expect(report.attachments).toHaveLength(2);

    const shot = report.attachments.find((a) => a.resolvedPath === "shot.png");
    expect(shot).toMatchObject({
      isImage: true,
      isCoLocated: true,
      sharedWithOtherNotes: [],
      suggestedDestinationPath: "Coffee/shot.png",
    });

    const pdf = report.attachments.find((a) => a.resolvedPath === "shared-chart.pdf");
    expect(pdf).toMatchObject({
      isImage: false,
      sharedWithOtherNotes: ["Grind Guide.md"],
    });
    expect(report.warnings.some((w) => w.includes("shared-chart.pdf"))).toBe(true);
  });
});
