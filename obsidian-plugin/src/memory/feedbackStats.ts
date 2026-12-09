import type { FeedbackRecord, Proposal, ProposalType } from "../types";

export type TypeLearningStatus =
  | "healthy"
  | "downranked"
  | "suppressed"
  | "insufficient-data";

export interface ProposalTypeStats {
  type: ProposalType;
  approved: number;
  edited: number;
  rejected: number;
  reverted: number;
  total: number;
  approvalRate: number;
  status: TypeLearningStatus;
  reason?: string;
}

export interface StatsWindowOptions {
  windowDays?: number;
  maxRecords?: number;
  minSamples?: number;
  suppressThreshold?: number;
  downrankThreshold?: number;
  now?: Date;
}

export const DEFAULT_STATS_WINDOW_DAYS = 30;
export const DEFAULT_MIN_SAMPLES = 4;
export const DEFAULT_SUPPRESS_THRESHOLD = 0.25;
export const DEFAULT_DOWNRANK_THRESHOLD = 0.5;

/**
 * Computes per-proposal-type approval rates over a rolling window.
 * Deduplicates by `proposalId` (keeping the latest outcome) so an approved proposal
 * that was later reverted counts as `reverted`, not both approved and reverted.
 */
export function computeProposalTypeStats(
  records: FeedbackRecord[],
  options: StatsWindowOptions = {}
): ProposalTypeStats[] {
  const windowDays = options.windowDays ?? DEFAULT_STATS_WINDOW_DAYS;
  const maxRecords = options.maxRecords ?? 200;
  const minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
  const suppressThreshold = options.suppressThreshold ?? DEFAULT_SUPPRESS_THRESHOLD;
  const downrankThreshold = options.downrankThreshold ?? DEFAULT_DOWNRANK_THRESHOLD;
  const now = options.now ?? new Date();
  const cutoffMs = now.getTime() - windowDays * 86_400_000;

  const recent = records
    .filter((r) => {
      const ts = Date.parse(r.ts);
      return Number.isNaN(ts) ? true : ts >= cutoffMs;
    })
    .slice(-maxRecords);

  // Deduplicate by proposalId so a later `reverted` overrides an earlier `approved`/`edited`.
  const finalByProposal = new Map<string, FeedbackRecord>();
  for (let i = 0; i < recent.length; i++) {
    const rec = recent[i];
    const key = rec.proposalId || `anon-${i}`;
    finalByProposal.set(key, rec);
  }

  const buckets = new Map<
    ProposalType,
    { approved: number; edited: number; rejected: number; reverted: number }
  >();

  for (const rec of finalByProposal.values()) {
    const bucket = buckets.get(rec.proposalType) ?? {
      approved: 0,
      edited: 0,
      rejected: 0,
      reverted: 0,
    };
    if (rec.outcome === "approved") bucket.approved += 1;
    else if (rec.outcome === "edited") bucket.edited += 1;
    else if (rec.outcome === "rejected") bucket.rejected += 1;
    else if (rec.outcome === "reverted") bucket.reverted += 1;
    buckets.set(rec.proposalType, bucket);
  }

  const stats: ProposalTypeStats[] = [];
  for (const [type, counts] of buckets.entries()) {
    const total = counts.approved + counts.edited + counts.rejected + counts.reverted;
    const positive = counts.approved + counts.edited;
    const approvalRate = total > 0 ? positive / total : 0;
    const pct = Math.round(approvalRate * 100);

    let status: TypeLearningStatus = "healthy";
    let reason: string | undefined;

    if (total < minSamples) {
      status = "insufficient-data";
    } else if (approvalRate <= suppressThreshold) {
      status = "suppressed";
      reason = `Suppressed: ${positive}/${total} approved (${pct}%) over last ${windowDays}d (${counts.rejected} rejected, ${counts.reverted} reverted)`;
    } else if (approvalRate < downrankThreshold) {
      status = "downranked";
      reason = `Down-ranked: ${positive}/${total} approved (${pct}%) over last ${windowDays}d (${counts.rejected} rejected, ${counts.reverted} reverted)`;
    }

    stats.push({
      type,
      ...counts,
      total,
      approvalRate,
      status,
      ...(reason ? { reason } : {}),
    });
  }

  return stats.sort((a, b) => b.total - a.total || a.type.localeCompare(b.type));
}

export interface FilteredProposalsResult<T extends Pick<Proposal, "type" | "confidence" | "title">> {
  kept: T[];
  suppressed: Array<{ proposal: T; reason: string }>;
  downrankedTypes: Array<{ type: ProposalType; reason: string }>;
  suppressedTypes: Array<{ type: ProposalType; reason: string }>;
}

/**
 * Applies rolling-window approval stats to generated proposals:
 * - Drops proposals of suppressed types (recording why)
 * - Down-ranks proposals of low-approval types by scaling their effective confidence
 */
export function applyStatsToProposals<T extends Pick<Proposal, "type" | "confidence" | "title">>(
  proposals: T[],
  stats: ProposalTypeStats[]
): FilteredProposalsResult<T> {
  const byType = new Map<ProposalType, ProposalTypeStats>();
  for (const s of stats) {
    byType.set(s.type, s);
  }

  const kept: T[] = [];
  const suppressed: Array<{ proposal: T; reason: string }> = [];

  for (const proposal of proposals) {
    const stat = byType.get(proposal.type);
    if (stat?.status === "suppressed") {
      suppressed.push({
        proposal,
        reason: stat.reason ?? `Low approval rate for ${proposal.type}`,
      });
      continue;
    }
    if (stat?.status === "downranked") {
      kept.push({
        ...proposal,
        confidence: Math.round(proposal.confidence * 0.65 * 100) / 100,
      });
      continue;
    }
    kept.push(proposal);
  }

  const suppressedTypes = stats
    .filter((s) => s.status === "suppressed")
    .map((s) => ({ type: s.type, reason: s.reason ?? "" }));
  const downrankedTypes = stats
    .filter((s) => s.status === "downranked")
    .map((s) => ({ type: s.type, reason: s.reason ?? "" }));

  return { kept, suppressed, downrankedTypes, suppressedTypes };
}

export function formatStatsGuidanceForPrompt(stats: ProposalTypeStats[]): string {
  const lines: string[] = [];
  for (const s of stats) {
    if (s.status === "suppressed") {
      lines.push(`- SUPPRESS \`${s.type}\`: ${s.reason}. Do NOT propose this type.`);
    } else if (s.status === "downranked") {
      lines.push(`- DOWN-RANK \`${s.type}\`: ${s.reason}. Only propose when confidence >= 0.90.`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : "(no types suppressed or down-ranked)";
}
