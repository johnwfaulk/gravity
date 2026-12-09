import { describe, expect, it } from "vitest";
import {
  applyStatsToProposals,
  computeProposalTypeStats,
  formatStatsGuidanceForPrompt,
} from "../src/memory/feedbackStats";
import type { FeedbackRecord, ProposalType } from "../src/types";

function makeRecord(
  id: string,
  proposalType: ProposalType,
  outcome: FeedbackRecord["outcome"],
  daysAgo = 1
): FeedbackRecord {
  const ts = new Date(Date.parse("2026-12-09T12:00:00Z") - daysAgo * 86_400_000).toISOString();
  return {
    ts,
    proposalId: id,
    proposalType,
    targetPath: "Note.md",
    title: `Proposal ${id}`,
    outcome,
  };
}

describe("feedbackStats", () => {
  const now = new Date("2026-12-09T12:00:00Z");

  it("tracks approved, edited, rejected, and reverted outcomes in a rolling window", () => {
    const records: FeedbackRecord[] = [
      makeRecord("p1", "add-links", "approved", 2),
      makeRecord("p2", "add-links", "edited", 3),
      makeRecord("p3", "add-links", "approved", 4),
      makeRecord("p4", "add-links", "approved", 5),
      // Approved then reverted -> deduplicates to reverted
      makeRecord("p5", "add-links", "approved", 6),
      makeRecord("p5", "add-links", "reverted", 5),
      // Outside 30d rolling window -> ignored
      makeRecord("old", "add-links", "rejected", 45),
    ];

    const stats = computeProposalTypeStats(records, { windowDays: 30, now });
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({
      type: "add-links",
      approved: 3,
      edited: 1,
      rejected: 0,
      reverted: 1,
      total: 5,
      approvalRate: 0.8,
      status: "healthy",
    });
  });

  it("suppresses and down-ranks consistently low-approval proposal types and explains why", () => {
    const records: FeedbackRecord[] = [
      // update-frontmatter: 1/5 = 20% -> suppressed
      makeRecord("f1", "update-frontmatter", "approved"),
      makeRecord("f2", "update-frontmatter", "rejected"),
      makeRecord("f3", "update-frontmatter", "rejected"),
      makeRecord("f4", "update-frontmatter", "rejected"),
      makeRecord("f5", "update-frontmatter", "reverted"),
      // create-folder-and-move: 2/5 = 40% -> downranked
      makeRecord("m1", "create-folder-and-move", "approved"),
      makeRecord("m2", "create-folder-and-move", "edited"),
      makeRecord("m3", "create-folder-and-move", "rejected"),
      makeRecord("m4", "create-folder-and-move", "rejected"),
      makeRecord("m5", "create-folder-and-move", "reverted"),
      // create-moc: only 2 samples -> insufficient-data (not penalized)
      makeRecord("c1", "create-moc", "rejected"),
      makeRecord("c2", "create-moc", "rejected"),
    ];

    const stats = computeProposalTypeStats(records, { now });
    const fm = stats.find((s) => s.type === "update-frontmatter");
    const move = stats.find((s) => s.type === "create-folder-and-move");
    const moc = stats.find((s) => s.type === "create-moc");

    expect(fm?.status).toBe("suppressed");
    expect(fm?.reason).toContain("1/5 approved (20%)");
    expect(move?.status).toBe("downranked");
    expect(move?.reason).toContain("2/5 approved (40%)");
    expect(moc?.status).toBe("insufficient-data");

    const filtered = applyStatsToProposals(
      [
        { type: "update-frontmatter" as const, confidence: 0.9, title: "Add tags" },
        { type: "create-folder-and-move" as const, confidence: 0.9, title: "Move note" },
        { type: "create-moc" as const, confidence: 0.85, title: "Make MOC" },
      ],
      stats
    );

    expect(filtered.suppressed).toHaveLength(1);
    expect(filtered.suppressed[0].proposal.type).toBe("update-frontmatter");
    expect(filtered.suppressed[0].reason).toContain("Suppressed");

    expect(filtered.kept).toHaveLength(2);
    const keptMove = filtered.kept.find((p) => p.type === "create-folder-and-move");
    expect(keptMove!.confidence).toBeLessThan(0.9);

    const guidance = formatStatsGuidanceForPrompt(stats);
    expect(guidance).toContain("SUPPRESS `update-frontmatter`");
    expect(guidance).toContain("DOWN-RANK `create-folder-and-move`");
  });
});
