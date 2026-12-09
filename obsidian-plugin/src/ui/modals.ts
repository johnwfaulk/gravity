import { App, Modal, Notice } from "obsidian";
import { formatUsageSummary } from "../memory/vaultBootstrap";
import type { SynthesisPayloadPreview, SynthesisResult } from "../types";

export class PayloadPreviewModal extends Modal {
  private payload: SynthesisPayloadPreview;

  constructor(app: App, payload: SynthesisPayloadPreview) {
    super(app);
    this.payload = payload;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("gravity-modal");

    contentEl.createEl("h2", { text: "Next Synthesis Payload Preview" });
    contentEl.createEl("p", {
      cls: "gravity-muted",
      text: "Read-only preview of the exact notes, metadata, and prompt that will be sent to the model on the next synthesis run.",
    });

    const stats = contentEl.createDiv({ cls: "gravity-stats-grid" });
    const addStat = (label: string, value: string) => {
      const card = stats.createDiv({ cls: "gravity-stat-card" });
      card.createEl("div", { cls: "gravity-stat-value", text: value });
      card.createEl("div", { cls: "gravity-stat-label", text: label });
    };
    addStat("Notes listed", String(this.payload.notesIncluded.length));
    addStat("Excluded notes", String(this.payload.excludedNoteCount));
    addStat("Est. tokens", `~${this.payload.estimatedTokens}`);

    contentEl.createEl("h4", {
      text: `Included notes (${this.payload.notesIncluded.length}) & events (${this.payload.eventsIncluded.length})`,
    });
    const noteSummary =
      this.payload.notesIncluded.length > 0
        ? this.payload.notesIncluded.join(", ")
        : "(none)";
    contentEl.createEl("p", { cls: "gravity-muted", text: noteSummary });

    const headerRow = contentEl.createDiv({ cls: "gravity-section-header" });
    headerRow.createEl("h4", {
      text: `Exact prompt (${this.payload.estimatedChars} chars)`,
    });
    const copyBtn = headerRow.createEl("button", {
      cls: "gravity-btn-subtle",
      text: "Copy prompt",
    });
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(this.payload.promptText);
        new Notice("Synthesis prompt copied to clipboard.");
      } catch {
        new Notice("Could not access clipboard.");
      }
    });

    contentEl.createEl("pre", {
      cls: "gravity-code-preview gravity-payload-pre",
      text: this.payload.promptText,
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class TeachGravityModal extends Modal {
  private initialText: string;
  private sourceNote?: string;
  private onSave: (
    text: string,
    polarity: "always" | "never",
    pinned: boolean
  ) => Promise<void>;

  constructor(
    app: App,
    options: {
      initialText?: string;
      sourceNote?: string;
      onSave: (
        text: string,
        polarity: "always" | "never",
        pinned: boolean
      ) => Promise<void>;
    }
  ) {
    super(app);
    this.initialText = options.initialText ?? "";
    this.sourceNote = options.sourceNote;
    this.onSave = options.onSave;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("gravity-modal");

    contentEl.createEl("h2", { text: "Teach Gravity" });
    contentEl.createEl("p", {
      cls: "gravity-muted",
      text: "Store an explicit preference (origin:user_explicit) that Gravity will follow in this vault.",
    });

    if (this.sourceNote) {
      contentEl.createEl("div", {
        cls: "gravity-memory-source",
        text: `Source note: ${this.sourceNote}`,
      });
    }

    const input = contentEl.createEl("textarea", {
      cls: "gravity-proposal-editor",
      attr: {
        rows: "3",
        placeholder: "Describe a pattern, style, or convention from your note...",
      },
    });
    input.value = this.initialText.trim();

    const pinLabel = contentEl.createEl("label", { cls: "gravity-impact-checkbox" });
    const pinCheckbox = pinLabel.createEl("input", { attr: { type: "checkbox" } });
    pinLabel.appendText(" Pin this rule (exempt from 90-day TTL expiry)");

    const actions = contentEl.createDiv({ cls: "gravity-proposal-actions" });
    const alwaysBtn = actions.createEl("button", {
      cls: "mod-cta",
      text: "Always do this",
    });
    const neverBtn = actions.createEl("button", {
      cls: "gravity-btn-danger",
      text: "Never do this",
    });

    const submit = async (polarity: "always" | "never") => {
      const value = input.value.trim();
      if (!value) {
        new Notice("Please enter or select text to teach Gravity.");
        return;
      }
      alwaysBtn.disabled = true;
      neverBtn.disabled = true;
      try {
        await this.onSave(value, polarity, pinCheckbox.checked);
        this.close();
      } catch (err) {
        new Notice(`Could not save rule: ${err instanceof Error ? err.message : String(err)}`);
        alwaysBtn.disabled = false;
        neverBtn.disabled = false;
      }
    };

    alwaysBtn.addEventListener("click", () => void submit("always"));
    neverBtn.addEventListener("click", () => void submit("never"));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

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

    if (this.result.usage) {
      contentEl.createEl("p", {
        cls: "gravity-muted",
        text: `Run usage: ${formatUsageSummary(this.result.usage)}`,
      });
    }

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
