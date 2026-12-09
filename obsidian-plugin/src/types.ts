export type SynthesisMode = "manual" | "hourly" | "daily";
export type EffortLevel = "low" | "medium" | "high";

export interface GravitySettings {
  agyPath: string;
  model: string;
  effort: EffortLevel;
  agentFolder: string;
  synthesisMode: SynthesisMode;
  dryRun: boolean;
  maxPendingProposals: number;
  proposalExpiryDays: number;
  staleNoteDays: number;
  contextualSuggestions: boolean;
  contextualModelFallback: boolean;
  learningMode: boolean;
  ignoredFolders: string[];
  ignoredTags: string[];
  enableGitVersioning: boolean;
  schemaPathOverride: string;
}

export const DEFAULT_SETTINGS: GravitySettings = {
  agyPath: "/Users/johnwfaulk/.local/bin/agy",
  model: "",
  effort: "medium",
  agentFolder: "_gravity",
  synthesisMode: "manual",
  dryRun: false,
  maxPendingProposals: 10,
  proposalExpiryDays: 14,
  staleNoteDays: 90,
  contextualSuggestions: true,
  contextualModelFallback: true,
  learningMode: false,
  ignoredFolders: [".obsidian", ".trash", "_gravity"],
  ignoredTags: ["#private"],
  enableGitVersioning: false,
  schemaPathOverride: "",
};

export type ProposalType =
  | "add-links"
  | "update-frontmatter"
  | "append-section"
  | "replace-text"
  | "create-folder-and-move"
  | "create-moc"
  | "create-template"
  | "update-playbook"
  | "connect-orphan"
  | "merge-or-link-duplicate"
  | "review-stale";

export type ProposalOperationKind =
  | "append"
  | "replace"
  | "frontmatter"
  | "create"
  | "move";

export interface ProposalOperation {
  kind: ProposalOperationKind;
  search?: string;
  content?: string;
  destinationPath?: string;
  frontmatterPatch?: Record<string, unknown>;
}

export type ProposalStatus =
  | "pending"
  | "approved"
  | "edited"
  | "rejected"
  | "reverted"
  | "expired"
  | "failed";

export interface FileSnapshotEntry {
  path: string;
  existed: boolean;
  content?: string;
  movedFrom?: string;
  movedTo?: string;
}

export interface ProposalSnapshot {
  proposalId: string;
  takenAt: string;
  operationKind: ProposalOperationKind;
  targetPath: string;
  destinationPath?: string;
  entries: FileSnapshotEntry[];
}

export interface Proposal {
  id: string;
  type: ProposalType;
  title: string;
  rationale: string;
  learningExplanation?: string;
  confidence: number;
  targetPath: string;
  operation: ProposalOperation;
  status: ProposalStatus;
  createdAt: string;
  resolvedAt?: string;
  revertedAt?: string;
  rejectionReason?: string;
  editedContent?: string;
}

export type MemoryOrigin = "user_explicit" | "user_edit" | "vault_note";

export type MemorySectionKey =
  | "user_model"
  | "emerging_taxonomy"
  | "active_focus"
  | "recent_feedback";

export interface MemoryBullet {
  section: MemorySectionKey;
  index: number;
  raw: string;
  text: string;
  createdDate: string;
  origin: MemoryOrigin;
  expires: string; // ISO date YYYY-MM-DD, "+90d", or "never"
  pinned: boolean;
  contested: boolean;
  sourceNote?: string;
}

export interface MemoryAuditRecord {
  ts: string;
  action: "edit" | "delete" | "pin" | "unpin" | "teach";
  section: MemorySectionKey;
  origin: "user_explicit";
  previousText?: string;
  newText?: string;
  sourceNote?: string;
}

export interface MemoryUpdate {
  action: "accept" | "contest" | "revoke" | "resolve";
  section: "user_model" | "emerging_taxonomy" | "active_focus";
  text: string;
  replaces?: string;
  sourceNote?: string;
  origin: MemoryOrigin;
  pinned?: boolean;
}

export interface RunUsageMetrics {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  durationSeconds?: number;
  model?: string;
  estimated?: boolean;
}

export interface RunUsageRecord extends RunUsageMetrics {
  ts: string;
  kind: "synthesis" | "dry-run" | "evolution" | "chat" | "contextual";
  promptChars: number;
  responseChars: number;
}

export interface SynthesisResult {
  summary: string;
  vaultShapeInsight?: string;
  digestMarkdown: string;
  memoryUpdates: MemoryUpdate[];
  proposals: Array<Omit<Proposal, "status" | "createdAt">>;
  suppressedProposals?: Array<{
    title: string;
    type: ProposalType;
    reason: string;
  }>;
  usage?: RunUsageMetrics;
  dryRun?: boolean;
}

export interface SynthesisPayloadPreview {
  notesIncluded: string[];
  excludedNoteCount: number;
  eventsIncluded: VaultEventRecord[];
  pendingProposalsIncluded: Array<{
    type: ProposalType;
    targetPath: string;
    title: string;
  }>;
  feedbackIncludedCount: number;
  promptText: string;
  estimatedChars: number;
  estimatedTokens: number;
  nextCursorLine: number;
}

export interface VaultEventRecord {
  ts: string;
  kind: "create" | "modify" | "rename" | "delete";
  path: string;
  oldPath?: string;
}

export interface FeedbackRecord {
  ts: string;
  proposalId: string;
  proposalType: ProposalType;
  targetPath: string;
  title: string;
  outcome: "approved" | "edited" | "rejected" | "reverted";
  reason?: string;
  proposedSnippet?: string;
  appliedSnippet?: string;
}

export type AgyStreamEvent =
  | { type: "init"; conversationId: string; cwd?: string }
  | { type: "delta"; text: string; stepIndex?: number }
  | { type: "status"; stepType: string; state: string; stepIndex?: number }
    | {
      type: "result";
      conversationId: string;
      status: "SUCCESS" | "ERROR";
      response: string;
      error?: string;
      durationSeconds?: number;
      usage?: RunUsageMetrics;
    }
  | { type: "error"; message: string };
