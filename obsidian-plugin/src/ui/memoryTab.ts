import { Notice } from "obsidian";
import type GravityPlugin from "../main";
import { BRAIN_CHAR_BUDGET, SECTION_LABELS } from "../memory/vaultBootstrap";
import type { MemoryBullet, MemorySectionKey } from "../types";

export class MemoryTab {
  private container: HTMLElement;
  private plugin: GravityPlugin;
  private editingKey: string | null = null;

  constructor(container: HTMLElement, plugin: GravityPlugin) {
    this.container = container;
    this.plugin = plugin;
  }

  render(): void {
    this.container.empty();
    this.container.addClass("gravity-memory-tab");

    const header = this.container.createDiv({ cls: "gravity-section-header" });
    header.createEl("h4", { text: "What Gravity knows" });
    const teachBtn = header.createEl("button", {
      cls: "mod-cta",
      text: "Teach Gravity",
    });
    teachBtn.addEventListener("click", () => {
      const active = this.plugin.app.workspace.getActiveFile();
      this.plugin.openTeachGravityModal("", active?.path);
    });

    const byteSize = this.plugin.memory.getBrainByteSize();
    const pct = Math.min(100, Math.round((byteSize / BRAIN_CHAR_BUDGET) * 100));
    const budgetBar = this.container.createDiv({ cls: "gravity-budget-card" });
    const budgetTop = budgetBar.createDiv({ cls: "gravity-budget-top" });
    budgetTop.createEl("span", { text: "Core memory injection size" });
    budgetTop.createEl("span", {
      cls: byteSize > BRAIN_CHAR_BUDGET ? "gravity-impact-warning" : "gravity-muted",
      text: `${byteSize} / ${BRAIN_CHAR_BUDGET} bytes (${pct}%)`,
    });
    const track = budgetBar.createDiv({ cls: "gravity-budget-track" });
    const fill = track.createDiv({ cls: "gravity-budget-fill" });
    fill.style.width = `${pct}%`;

    const bullets = this.plugin.memory.listMemoryBullets();
    if (bullets.length === 0) {
      const empty = this.container.createDiv({ cls: "gravity-empty-state" });
      empty.createEl("h4", { text: "Nothing stored yet" });
      empty.createEl("p", {
        text: "Zero-folder start active. Gravity hasn't saved any memory bullets yet. Use 'Teach Gravity' or run Synthesis / Evolution to build vault memory.",
      });
      return;
    }

    const bySection = new Map<MemorySectionKey, MemoryBullet[]>();
    for (const b of bullets) {
      const arr = bySection.get(b.section) ?? [];
      arr.push(b);
      bySection.set(b.section, arr);
    }

    for (const [section, items] of bySection.entries()) {
      const secEl = this.container.createDiv({ cls: "gravity-brain-section" });
      secEl.createEl("h4", { text: `${SECTION_LABELS[section]} (${items.length})` });
      const list = secEl.createDiv({ cls: "gravity-memory-list" });
      for (const bullet of items) {
        this.renderBulletCard(list, bullet);
      }
    }
  }

  protected renderBulletCard(parent: HTMLElement, bullet: MemoryBullet): void {
    const bulletKey = `${bullet.section}:${bullet.index}`;
    const isEditing = this.editingKey === bulletKey;

    const card = parent.createDiv({
      cls: `gravity-memory-card ${bullet.pinned ? "is-pinned" : ""}`,
    });

    const metaRow = card.createDiv({ cls: "gravity-memory-meta" });
    metaRow.createEl("span", {
      cls: `gravity-badge gravity-origin-${bullet.origin}`,
      text: `origin:${bullet.origin}`,
    });
    if (bullet.createdDate) {
      metaRow.createEl("span", {
        cls: "gravity-muted",
        text: `Created: ${bullet.createdDate}`,
      });
    }
    metaRow.createEl("span", {
      cls: bullet.pinned ? "gravity-pinned-badge" : "gravity-muted",
      text: bullet.pinned ? "Pinned (no expiry)" : `Expires: ${bullet.expires}`,
    });

    if (isEditing) {
      const textarea = card.createEl("textarea", {
        cls: "gravity-proposal-editor",
        attr: { rows: "2" },
      });
      textarea.value = bullet.text;

      const editActions = card.createDiv({ cls: "gravity-proposal-actions" });
      const saveBtn = editActions.createEl("button", { cls: "mod-cta", text: "Save" });
      saveBtn.addEventListener("click", async () => {
        try {
          await this.plugin.memory.editMemoryBullet(bullet.section, bullet.index, textarea.value);
          this.editingKey = null;
          new Notice("Memory bullet updated (origin:user_explicit).");
          this.render();
        } catch (err) {
          new Notice(`Update failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      });

      const cancelBtn = editActions.createEl("button", {
        cls: "gravity-btn-subtle",
        text: "Cancel",
      });
      cancelBtn.addEventListener("click", () => {
        this.editingKey = null;
        this.render();
      });
    } else {
      card.createEl("div", {
        cls: "gravity-memory-text",
        text: bullet.contested ? `[CONTESTED] ${bullet.text}` : bullet.text,
      });

      if (bullet.sourceNote) {
        const srcRow = card.createDiv({ cls: "gravity-memory-source" });
        srcRow.appendText("Source: ");
        const link = srcRow.createEl("a", {
          text: `[[${bullet.sourceNote}]]`,
          cls: "gravity-note-link",
        });
        link.addEventListener("click", (e) => {
          e.preventDefault();
          void this.plugin.app.workspace.openLinkText(bullet.sourceNote!, "", false);
        });
      }

      const actions = card.createDiv({ cls: "gravity-proposal-actions" });
      const editBtn = actions.createEl("button", {
        cls: "gravity-btn-subtle",
        text: "Edit",
      });
      editBtn.addEventListener("click", () => {
        this.editingKey = bulletKey;
        this.render();
      });

      const pinBtn = actions.createEl("button", {
        cls: "gravity-btn-subtle",
        text: bullet.pinned ? "Unpin" : "Pin",
      });
      pinBtn.addEventListener("click", async () => {
        try {
          await this.plugin.memory.togglePinMemoryBullet(bullet.section, bullet.index);
          new Notice(bullet.pinned ? "Memory bullet unpinned." : "Memory bullet pinned (exempt from TTL expiry).");
          this.render();
        } catch (err) {
          new Notice(`Pin toggle failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      });

      const deleteBtn = actions.createEl("button", {
        cls: "gravity-btn-danger",
        text: "Delete",
      });
      deleteBtn.addEventListener("click", async () => {
        try {
          await this.plugin.memory.deleteMemoryBullet(bullet.section, bullet.index);
          new Notice("Memory bullet deleted & archived (origin:user_explicit).");
          this.render();
        } catch (err) {
          new Notice(`Delete failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
    }
  }
}
