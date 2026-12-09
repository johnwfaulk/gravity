import { ItemView, WorkspaceLeaf } from "obsidian";
import type GravityPlugin from "../main";
import { BrainTab } from "./brainTab";
import { ChatTab } from "./chatTab";
import { MemoryTab } from "./memoryTab";
import { ProposalsTab } from "./proposalsTab";

export const GRAVITY_VIEW_TYPE = "gravity-agent-sidebar";

export type ActiveTab = "chat" | "proposals" | "knows" | "brain";

export class GravityView extends ItemView {
  private plugin: GravityPlugin;
  private activeTab: ActiveTab = "chat";
  private statusBannerEl!: HTMLElement;
  private tabsBarEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private chatTab?: ChatTab;
  private proposalsTab?: ProposalsTab;
  private memoryTab?: MemoryTab;
  private brainTab?: BrainTab;
  private unsubscribeProposals?: () => void;

  constructor(leaf: WorkspaceLeaf, plugin: GravityPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return GRAVITY_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Gravity";
  }

  getIcon(): string {
    return "sparkles";
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass("gravity-root");

    const header = root.createDiv({ cls: "gravity-header" });
    header.createEl("span", { cls: "gravity-title", text: "Gravity" });
    this.statusBannerEl = header.createEl("span", { cls: "gravity-status-banner" });

    this.tabsBarEl = root.createDiv({ cls: "gravity-tabs-bar" });
    this.bodyEl = root.createDiv({ cls: "gravity-tab-body" });

    this.renderTabsBar();
    this.renderActiveTab();

    this.unsubscribeProposals = this.plugin.proposals.onChange(() => {
      this.renderTabsBar();
      if (this.activeTab === "proposals") {
        this.proposalsTab?.render();
      } else if (this.activeTab === "knows") {
        this.memoryTab?.render();
      } else if (this.activeTab === "brain") {
        this.brainTab?.render();
      }
    });

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.chatTab?.refreshActiveNoteLabel();
      })
    );
  }

  async onClose(): Promise<void> {
    this.unsubscribeProposals?.();
  }

  setStatusText(status: string | null): void {
    if (!this.statusBannerEl) return;
    this.statusBannerEl.setText(status ?? "");
  }

  refreshAll(): void {
    this.renderTabsBar();
    if (this.activeTab === "proposals") {
      this.proposalsTab?.render();
    } else if (this.activeTab === "knows") {
      this.memoryTab?.render();
    } else if (this.activeTab === "brain") {
      this.brainTab?.render();
    }
  }

  switchTab(tab: ActiveTab): void {
    this.activeTab = tab;
    this.renderTabsBar();
    this.renderActiveTab();
  }

  private renderTabsBar(): void {
    this.tabsBarEl.empty();
    const pendingCount = Math.min(
      this.plugin.proposals.listPending().length,
      this.plugin.settings.maxPendingProposals || 10
    );

    const tabs: Array<{ id: ActiveTab; label: string }> = [
      { id: "chat", label: "Chat" },
      {
        id: "proposals",
        label: pendingCount > 0 ? `Proposals (${pendingCount})` : "Proposals",
      },
      { id: "knows", label: "What Gravity knows" },
      { id: "brain", label: "Brain" },
    ];

    for (const t of tabs) {
      const btn = this.tabsBarEl.createEl("button", {
        cls: `gravity-tab-btn ${this.activeTab === t.id ? "is-active" : ""}`,
        text: t.label,
      });
      btn.addEventListener("click", () => this.switchTab(t.id));
    }
  }

  private renderActiveTab(): void {
    this.bodyEl.empty();
    if (this.activeTab === "chat") {
      this.chatTab = new ChatTab(this.bodyEl, this.plugin, this);
      this.chatTab.render();
    } else if (this.activeTab === "proposals") {
      this.proposalsTab = new ProposalsTab(this.bodyEl, this.plugin);
      this.proposalsTab.render();
    } else if (this.activeTab === "knows") {
      this.memoryTab = new MemoryTab(this.bodyEl, this.plugin);
      this.memoryTab.render();
    } else {
      this.brainTab = new BrainTab(this.bodyEl, this.plugin, this);
      this.brainTab.render();
    }
  }
}
