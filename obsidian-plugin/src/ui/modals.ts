import { App, Modal } from "obsidian";
import type { SynthesisResult } from "../types";

export class DryRunResultModal extends Modal {
  private result: SynthesisResult;

  constructor(app: App, result: SynthesisResult) {
    super(app);
    this.result = result;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("gravity-modal");

    contentEl.createEl("h2", { text: "Gravity Dry-Run Synthesis Preview" });
    contentEl.createEl("p", {
      cls: "gravity-impact-warning",
      text: "Dry run — nothing was queued, written to your vault, or saved to memory.",
    });

    if (this.result.summary) {
      contentEl.createEl("h4", { text: "Summary" });
      contentEl.createEl("p", { text: this.result.summary });
    }

    if (this.result.vaultShapeInsight) {
      contentEl.createEl("h4", { text: "Vault Shape Insight" });
      contentEl.createEl("p", { text: this.result.vaultShapeInsight });
    }

    const proposals = this.result.proposals ?? [];
    contentEl.createEl("h4", {
      text: `Proposals that would have been queued (${proposals.length})`,
    });
    if (proposals.length === 0) {
      contentEl.createEl("p", {
        cls: "gravity-muted",
        text: "No proposals would be queued (vault appears settled).",
      });
    } else {
      const list = contentEl.createDiv({ cls: "gravity-proposal-list" });
      for (const p of proposals) {
        const card = list.createDiv({ cls: "gravity-proposal-card" });
        const top = card.createDiv({ cls: "gravity-proposal-top" });
        top.createEl("span", { cls: "gravity-badge", text: p.type });
        top.createEl("span", {
          cls: "gravity-confidence",
          text: `${Math.round((p.confidence ?? 0) * 100)}%`,
        });
        card.createEl("div", { cls: "gravity-proposal-title", text: p.title });
        card.createEl("div", { cls: "gravity-proposal-rationale", text: p.rationale });
        const destSuffix =
          p.operation.kind === "move" && p.operation.destinationPath
            ? ` → ${p.operation.destinationPath}`
            : "";
        card.createEl("div", {
          cls: "gravity-proposal-target",
          text: `${p.targetPath}${destSuffix}`,
        });
        if (p.operation.content) {
          card.createEl("pre", {
            cls: "gravity-code-preview",
            text: p.operation.content,
          });
        } else if (p.operation.frontmatterPatch) {
          card.createEl("pre", {
            cls: "gravity-code-preview",
            text: JSON.stringify(p.operation.frontmatterPatch, null, 2),
          });
        }
      }
    }

    const memUpdates = this.result.memoryUpdates ?? [];
    contentEl.createEl("h4", {
      text: `Memory updates that would have been recorded (${memUpdates.length})`,
    });
    if (memUpdates.length === 0) {
      contentEl.createEl("p", { cls: "gravity-muted", text: "None." });
    } else {
      const ul = contentEl.createEl("ul");
      for (const m of memUpdates) {
        ul.createEl("li", {
          text: `[${m.action} | ${m.section} | origin:${m.origin}] ${m.text}`,
        });
      }
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
