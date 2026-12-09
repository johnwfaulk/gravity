import { Component, MarkdownRenderer } from "obsidian";
import type GravityPlugin from "../main";
import { computeProposalTypeStats } from "../memory/feedbackStats";
import { BRAIN_CHAR_BUDGET, formatUsageSummary } from "../memory/vaultBootstrap";

export class BrainTab {
  private container: HTMLElement;
  private plugin: GravityPlugin;
  private parentComponent: Component;

  constructor(container: HTMLElement, plugin: GravityPlugin, parentComponent: Component) {
    this.container = container;
    this.plugin = plugin;
    this.parentComponent = parentComponent;
  }

  render(): void {
    this.container.empty();
    this.container.addClass("gravity-brain-tab");

    const actionsRow = this.container.createDiv({ cls: "gravity-brain-actions" });
    const synthBtn = actionsRow.createEl("button", {
      cls: "mod-cta",
      text: "Run Synthesis",
    });
    synthBtn.addEventListener("click", () => void this.plugin.runSynthesisWithNotice());

    const dryRunBtn = actionsRow.createEl("button", {
      text: "Dry Run",
    });
    dryRunBtn.addEventListener("click", () =>
      void this.plugin.runSynthesisWithNotice(undefined, { dryRun: true })
    );

    const previewBtn = actionsRow.createEl("button", {
      text: "Preview payload",
    });
    previewBtn.addEventListener("click", () => this.plugin.openPayloadPreviewModal());

    const linksTplBtn = actionsRow.createEl("button", {
      text: "Links & Templates",
    });
    linksTplBtn.addEventListener("click", () =>
      void this.plugin.runSynthesisWithNotice(
        "Focus specifically on proposing reusable Obsidian templates (create-template under Templates/) for recurring note patterns and weaving high-value inline [[wikilinks]] and reciprocal backlinks (## Related or inline links) across related notes."
      )
    );

    const evolveBtn = actionsRow.createEl("button", {
      text: "Run Evolution",
    });
    evolveBtn.addEventListener("click", () => void this.plugin.runEvolutionWithNotice());

    const { events } = this.plugin.journal.readUnprocessedEvents();
    const feedback = this.plugin.memory.readRecentFeedback(10);
    const brainText = this.plugin.memory.readBrain();
    const brainBytes = this.plugin.memory.getBrainByteSize();

    // Telemetry & Budget summary cards
    const statsGrid = this.container.createDiv({ cls: "gravity-stats-grid" });
    this.addStat(statsGrid, "Unprocessed events", String(events.length));
    this.addStat(statsGrid, "Feedback signals", String(feedback.length));
    this.addStat(statsGrid, "Memory budget", `${brainBytes} / ${BRAIN_CHAR_BUDGET} B`);

    // Rolling-window approval rate per proposal type
    const typeStats = computeProposalTypeStats(this.plugin.memory.readRecentFeedback(200));
    if (typeStats.length > 0) {
      const statsSec = this.container.createDiv({ cls: "gravity-brain-section" });
      statsSec.createEl("h4", { text: "Learning Stats (30d rolling)" });
      const table = statsSec.createEl("table", { cls: "gravity-stats-table" });
      const thead = table.createEl("thead").createEl("tr");
      for (const col of ["Type", "Rate", "OK", "Edit", "Rej", "Undo"]) {
        thead.createEl("th", { text: col });
      }
      const tbody = table.createEl("tbody");
      for (const s of typeStats) {
        const tr = tbody.createEl("tr", { cls: `gravity-stat-row-${s.status}` });
        const typeCell = tr.createEl("td");
        typeCell.createEl("span", { text: s.type });
        if (s.status === "suppressed" || s.status === "downranked") {
          typeCell.createEl("div", {
            cls: "gravity-impact-warning",
            text: s.status === "suppressed" ? "suppressed" : "down-ranked",
          });
        }
        tr.createEl("td", { text: `${Math.round(s.approvalRate * 100)}%` });
        tr.createEl("td", { text: String(s.approved) });
        tr.createEl("td", { text: String(s.edited) });
        tr.createEl("td", { text: String(s.rejected) });
        tr.createEl("td", { text: String(s.reverted) });
      }
    }

    // Live Vault Shape insight callout
    const shape = this.plugin.memory.readVaultShapeInsight();
    if (shape?.insight) {
      const shapeCard = this.container.createDiv({ cls: "gravity-shape-card" });
      shapeCard.createEl("div", { cls: "gravity-shape-label", text: "Emerging Vault Shape" });
      shapeCard.createEl("div", { cls: "gravity-shape-text", text: shape.insight });
    }

    // Brain preview
    const brainSection = this.container.createDiv({ cls: "gravity-brain-section" });
    const brainHeader = brainSection.createDiv({ cls: "gravity-section-header" });
    brainHeader.createEl("h4", { text: "Living Brain" });
    if (this.plugin.memory.hasBrainFile()) {
      const openBtn = brainHeader.createEl("button", {
        cls: "gravity-btn-subtle",
        text: "Open note",
      });
      openBtn.addEventListener("click", () => {
        void this.plugin.app.workspace.openLinkText(
          this.plugin.memory.getBrainVaultRelPath(),
          "",
          false
        );
      });
    }

    if (!brainText) {
      brainSection.createEl("p", {
        cls: "gravity-muted",
        text: "Zero-folder state active: no `_gravity/brain.md` has been created yet. It will appear automatically once Gravity learns from your notes or feedback.",
      });
    } else {
      const preview = brainSection.createDiv({ cls: "gravity-brain-preview" });
      void MarkdownRenderer.render(
        this.plugin.app,
        brainText,
        preview,
        this.plugin.memory.getBrainVaultRelPath(),
        this.parentComponent
      );
    }

    // Playbooks
    const playbooks = this.plugin.memory.listPlaybooks();
    const playbooksSec = this.container.createDiv({ cls: "gravity-brain-section" });
    playbooksSec.createEl("h4", { text: `Active Playbooks (${playbooks.length})` });
    if (playbooks.length === 0) {
      playbooksSec.createEl("p", {
        cls: "gravity-muted",
        text: "No playbooks yet. As repeatable workflows emerge, Gravity will propose focused playbooks for your approval.",
      });
    } else {
      const ul = playbooksSec.createEl("ul", { cls: "gravity-link-list" });
      for (const pb of playbooks) {
        const li = ul.createEl("li");
        const a = li.createEl("a", { text: pb.name });
        a.addEventListener("click", (e) => {
          e.preventDefault();
          void this.plugin.app.workspace.openLinkText(pb.relPath, "", false);
        });
      }
    }

    // Recent Digests
    const digests = this.plugin.memory.listDigests().slice(0, 7);
    const digestsSec = this.container.createDiv({ cls: "gravity-brain-section" });
    digestsSec.createEl("h4", { text: `Recent Digests (${digests.length})` });
    if (digests.length === 0) {
      digestsSec.createEl("p", {
        cls: "gravity-muted",
        text: "No synthesis digests yet.",
      });
    } else {
      const ul = digestsSec.createEl("ul", { cls: "gravity-link-list" });
      for (const d of digests) {
        const li = ul.createEl("li");
        const a = li.createEl("a", { text: d.name });
        a.addEventListener("click", (e) => {
          e.preventDefault();
          void this.plugin.app.workspace.openLinkText(d.relPath, "", false);
        });
      }
    }

    // Per-run token / cost estimates
    const recentUsage = this.plugin.memory.readRecentUsage(8);
    if (recentUsage.length > 0) {
      const usageSec = this.container.createDiv({ cls: "gravity-brain-section" });
      usageSec.createEl("h4", { text: "Recent Run Usage" });
      const ul = usageSec.createEl("ul", { cls: "gravity-link-list" });
      for (const u of recentUsage) {
        const when = u.ts.slice(0, 16).replace("T", " ");
        ul.createEl("li", {
          cls: "gravity-muted",
          text: `${when} · ${u.kind} — ${formatUsageSummary(u)}`,
        });
      }
    }
  }

  private addStat(parent: HTMLElement, label: string, value: string): void {
    const card = parent.createDiv({ cls: "gravity-stat-card" });
    card.createEl("div", { cls: "gravity-stat-value", text: value });
    card.createEl("div", { cls: "gravity-stat-label", text: label });
  }
}
