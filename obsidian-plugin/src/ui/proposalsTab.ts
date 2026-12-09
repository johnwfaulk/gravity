import { Notice } from "obsidian";
import type GravityPlugin from "../main";
import { computeProposalTypeStats } from "../memory/feedbackStats";
import { getLearningExplanation } from "../memory/learningExplainer";
import type { Proposal } from "../types";

export class ProposalsTab {
  private container: HTMLElement;
  private plugin: GravityPlugin;
  private showResolved = false;

  constructor(container: HTMLElement, plugin: GravityPlugin) {
    this.container = container;
    this.plugin = plugin;
  }

  render(): void {
    this.container.empty();
    this.container.addClass("gravity-proposals-tab");

    this.plugin.proposals.expireStaleProposals(this.plugin.settings.proposalExpiryDays);

    const typeStats = computeProposalTypeStats(this.plugin.memory.readRecentFeedback(200));
    const maxPending = this.plugin.settings.maxPendingProposals || 10;
    const ranked = this.plugin.proposals.listPendingRanked({
      stats: typeStats,
      limit: maxPending,
    });

    const all = this.plugin.proposals.listAll();
    const resolved = all.filter((p) => p.status !== "pending");
    const recentlyUndoable = all
      .filter(
        (p) =>
          (p.status === "approved" || p.status === "edited") &&
          this.plugin.proposals.hasSnapshot(p.id)
      )
      .slice(0, 3);
    const visible = this.showResolved ? all : ranked.visible;

    const header = this.container.createDiv({ cls: "gravity-section-header" });
    const countLabel =
      ranked.overflowCount > 0 && !this.showResolved
        ? `Top ${ranked.visible.length} of ${ranked.totalPending} pending`
        : `${ranked.totalPending} pending proposal${ranked.totalPending === 1 ? "" : "s"}`;
    header.createEl("span", {
      text: countLabel,
      cls: "gravity-count-label",
    });

    const controls = header.createDiv({ cls: "gravity-header-actions" });
    const toggleBtn = controls.createEl("button", {
      cls: "gravity-btn-subtle",
      text: this.showResolved
        ? "Pending only"
        : resolved.length > 0
          ? `Show history (${resolved.length})`
          : "Show history",
    });
    toggleBtn.addEventListener("click", () => {
      this.showResolved = !this.showResolved;
      this.render();
    });

    const previewBtn = controls.createEl("button", {
      cls: "gravity-btn-subtle",
      text: "Preview payload",
    });
    previewBtn.addEventListener("click", () => this.plugin.openPayloadPreviewModal());

    const synthBtn = controls.createEl("button", {
      cls: "mod-cta",
      text: "Synthesize",
    });
    synthBtn.addEventListener("click", () => void this.plugin.runSynthesisWithNotice());

    if (!this.showResolved && ranked.overflowCount > 0) {
      this.container.createEl("div", {
        cls: "gravity-muted",
        text: `Showing top ${ranked.visible.length} ranked by estimated value (${ranked.overflowCount} lower-ranked deferred; unactioned proposals expire after ${this.plugin.settings.proposalExpiryDays}d).`,
      });
    }

    // Explain any suppressed or down-ranked proposal types based on rolling approval stats
    const adjusted = typeStats.filter(
      (s) => s.status === "suppressed" || s.status === "downranked"
    );
    if (adjusted.length > 0) {
      const banner = this.container.createDiv({ cls: "gravity-info-banner" });
      banner.createEl("strong", { text: "Adaptive filtering active:" });
      for (const s of adjusted) {
        banner.createEl("div", {
          text: `${s.type} — ${s.reason ?? s.status}`,
        });
      }
    }

    if (visible.length === 0) {
      const empty = this.container.createDiv({ cls: "gravity-empty-state" });
      empty.createEl("h4", { text: "No pending proposals" });
      empty.createEl("p", {
        text: "Gravity never silently modifies your notes. Run Synthesis after writing a few notes to review suggested links, emergent folders, or playbooks.",
      });
    } else {
      const listEl = this.container.createDiv({ cls: "gravity-proposal-list" });
      for (const proposal of visible) {
        this.renderProposalCard(listEl, proposal);
      }
    }

    if (!this.showResolved && recentlyUndoable.length > 0) {
      const undoSec = this.container.createDiv({ cls: "gravity-brain-section" });
      undoSec.createEl("h4", { text: "Recently applied (undo available)" });
      const undoList = undoSec.createDiv({ cls: "gravity-proposal-list" });
      for (const proposal of recentlyUndoable) {
        this.renderProposalCard(undoList, proposal);
      }
    }
  }

  private renderProposalCard(parent: HTMLElement, proposal: Proposal): void {
    const card = parent.createDiv({
      cls: `gravity-proposal-card status-${proposal.status}`,
    });

    const top = card.createDiv({ cls: "gravity-proposal-top" });
    top.createEl("span", { cls: "gravity-badge", text: proposal.type });
    top.createEl("span", {
      cls: "gravity-confidence",
      text: `${Math.round(proposal.confidence * 100)}%`,
    });

    card.createEl("div", { cls: "gravity-proposal-title", text: proposal.title });
    card.createEl("div", { cls: "gravity-proposal-rationale", text: proposal.rationale });

    if (this.plugin.settings.learningMode) {
      const tip = card.createDiv({ cls: "gravity-learning-tip" });
      tip.createEl("strong", { text: "Why this helps: " });
      tip.appendText(getLearningExplanation(proposal));
    }

    const targetRow = card.createDiv({ cls: "gravity-proposal-target" });
    const targetLink = targetRow.createEl("a", {
      text: proposal.targetPath,
      cls: "gravity-note-link",
    });
    targetLink.addEventListener("click", (e) => {
      e.preventDefault();
      void this.plugin.app.workspace.openLinkText(proposal.targetPath, "", false);
    });

    if (proposal.operation.kind === "move" && proposal.operation.destinationPath) {
      targetRow.createEl("span", {
        text: ` → ${proposal.operation.destinationPath}`,
        cls: "gravity-move-arrow",
      });
    }

    // Move impact preview (inbound links, embeds, attachments) before approval
    let selectedAttachmentMoves: Array<{ from: string; to: string }> = [];
    if (
      proposal.status === "pending" &&
      proposal.operation.kind === "move" &&
      proposal.operation.destinationPath
    ) {
      const impactBox = card.createDiv({ cls: "gravity-impact-box" });
      impactBox.createEl("div", {
        cls: "gravity-muted",
        text: "Analyzing inbound links, embeds & attachments...",
      });
      const destPath = proposal.operation.destinationPath;
      void this.plugin.computeMoveImpact(proposal.targetPath, destPath).then((report) => {
        if (!impactBox.isConnected) return;
        impactBox.empty();
        impactBox.createEl("div", {
          cls: "gravity-impact-heading",
          text: "Move impact (via fileManager.renameFile — links auto-update):",
        });
        const linksText =
          report.inboundLinks.length > 0
            ? `Inbound links (${report.inboundLinks.length}): ${report.inboundLinks.slice(0, 5).join(", ")}${report.inboundLinks.length > 5 ? "…" : ""}`
            : "Inbound links: none";
        impactBox.createEl("div", { cls: "gravity-impact-row", text: linksText });

        const embedsText =
          report.inboundEmbeds.length > 0
            ? `Inbound embeds (${report.inboundEmbeds.length}): ${report.inboundEmbeds.slice(0, 5).join(", ")}${report.inboundEmbeds.length > 5 ? "…" : ""}`
            : "Inbound embeds: none";
        impactBox.createEl("div", { cls: "gravity-impact-row", text: embedsText });

        if (report.attachments.length > 0) {
          const attSummary = report.attachments
            .map(
              (a) =>
                `${a.resolvedPath}${a.isImage ? " (image)" : " (attachment)"}${
                  a.sharedWithOtherNotes.length > 0 ? " [shared]" : ""
                }`
            )
            .join(", ");
          impactBox.createEl("div", {
            cls: "gravity-impact-row",
            text: `Attachments & embeds (${report.attachments.length}): ${attSummary}`,
          });

          const coLocatedUnshared = report.attachments.filter(
            (a) => a.isCoLocated && a.sharedWithOtherNotes.length === 0
          );
          if (coLocatedUnshared.length > 0) {
            const label = impactBox.createEl("label", { cls: "gravity-impact-checkbox" });
            const checkbox = label.createEl("input", { attr: { type: "checkbox" } });
            label.appendText(
              ` Also move ${coLocatedUnshared.length} co-located attachment${
                coLocatedUnshared.length === 1 ? "" : "s"
              } alongside note`
            );
            checkbox.addEventListener("change", () => {
              selectedAttachmentMoves = checkbox.checked
                ? coLocatedUnshared.map((a) => ({
                    from: a.resolvedPath,
                    to: a.suggestedDestinationPath,
                  }))
                : [];
            });
          }
        } else {
          impactBox.createEl("div", {
            cls: "gravity-impact-row",
            text: "Attachments & embedded images: none",
          });
        }

        for (const warn of report.warnings) {
          impactBox.createEl("div", { cls: "gravity-impact-warning", text: `⚠ ${warn}` });
        }
      });
    }

    // Operation preview / editable content (enables PRELUDE implicit edit learning)
    let editArea: HTMLTextAreaElement | null = null;
    const op = proposal.operation;
    if (op.kind === "replace" && op.search) {
      const diffBox = card.createDiv({ cls: "gravity-diff-preview" });
      diffBox.createEl("div", { cls: "gravity-diff-label", text: "Replacing:" });
      diffBox.createEl("pre", { cls: "gravity-diff-old", text: op.search });
    }

    if (op.kind === "frontmatter" && op.frontmatterPatch) {
      card.createEl("pre", {
        cls: "gravity-code-preview",
        text: JSON.stringify(op.frontmatterPatch, null, 2),
      });
    } else if (
      (op.kind === "append" || op.kind === "replace" || op.kind === "create") &&
      op.content !== undefined
    ) {
      if (proposal.status === "pending") {
        editArea = card.createEl("textarea", {
          cls: "gravity-proposal-editor",
          attr: { rows: "4" },
        });
        editArea.value = op.content;
      } else {
        card.createEl("pre", {
          cls: "gravity-code-preview",
          text: proposal.editedContent ?? op.content,
        });
      }
    }

    if (proposal.status !== "pending") {
      const statusRow = card.createDiv({ cls: "gravity-resolved-meta" });
      statusRow.setText(
        `Status: ${proposal.status}${proposal.rejectionReason ? ` — ${proposal.rejectionReason}` : ""}`
      );
      if (
        (proposal.status === "approved" || proposal.status === "edited") &&
        this.plugin.proposals.hasSnapshot(proposal.id)
      ) {
        const undoActions = card.createDiv({ cls: "gravity-proposal-actions" });
        const undoBtn = undoActions.createEl("button", {
          cls: "gravity-btn-subtle",
          text: "Undo",
        });
        undoBtn.addEventListener("click", async () => {
          undoBtn.disabled = true;
          try {
            await this.plugin.revertProposal(proposal.id);
            new Notice("Proposal reverted and restored from snapshot.");
            this.render();
          } catch (err) {
            new Notice(`Could not undo proposal: ${err instanceof Error ? err.message : String(err)}`);
            undoBtn.disabled = false;
          }
        });
      }
      return;
    }

    const reasonInput = card.createEl("input", {
      cls: "gravity-reason-input",
      attr: {
        type: "text",
        placeholder: "Optional rejection reason (helps Gravity adapt)...",
      },
    });

    const actions = card.createDiv({ cls: "gravity-proposal-actions" });
    const approveBtn = actions.createEl("button", {
      cls: "mod-cta",
      text: "Approve",
    });
    if (editArea) {
      editArea.addEventListener("input", () => {
        const edited = editArea!.value.trim() !== (op.content ?? "").trim();
        approveBtn.setText(edited ? "Approve (edited)" : "Approve");
      });
    }

    approveBtn.addEventListener("click", async () => {
      approveBtn.disabled = true;
      try {
        const edited = editArea ? editArea.value : undefined;
        const applied = await this.plugin.applyProposal(
          proposal.id,
          edited,
          selectedAttachmentMoves.length > 0
            ? { attachmentMoves: selectedAttachmentMoves }
            : undefined
        );
        new Notice(
          applied.status === "edited"
            ? "Applied edited proposal & logged your preference!"
            : "Proposal applied & logged."
        );
        this.render();
      } catch (err) {
        new Notice(`Could not apply proposal: ${err instanceof Error ? err.message : String(err)}`);
        approveBtn.disabled = false;
      }
    });

    const rejectBtn = actions.createEl("button", {
      cls: "gravity-btn-danger",
      text: "Reject",
    });
    rejectBtn.addEventListener("click", async () => {
      rejectBtn.disabled = true;
      await this.plugin.proposals.rejectProposal(proposal.id, reasonInput.value);
      new Notice("Rejected proposal & logged feedback for Gravity.");
      this.render();
    });
  }
}
