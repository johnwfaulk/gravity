import { ItemView, TFile, WorkspaceLeaf } from "obsidian";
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
  private contextualBarEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private chatTab?: ChatTab;
  private proposalsTab?: ProposalsTab;
  private memoryTab?: MemoryTab;
  private brainTab?: BrainTab;
  private unsubscribeProposals?: () => void;
  private contextualReqSeq = 0;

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
    this.contextualBarEl = root.createDiv({ cls: "gravity-contextual-panel gravity-hidden" });
    this.bodyEl = root.createDiv({ cls: "gravity-tab-body" });

    this.renderTabsBar();
    this.renderActiveTab();
    void this.refreshContextualSuggestions(this.app.workspace.getActiveFile());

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
        void this.refreshContextualSuggestions(this.app.workspace.getActiveFile());
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        this.chatTab?.refreshActiveNoteLabel();
        void this.refreshContextualSuggestions(file);
      })
    );
  }

  async refreshContextualSuggestions(file: TFile | null): Promise<void> {
    if (!this.contextualBarEl) return;
    if (!this.plugin.settings.contextualSuggestions || !file || file.extension !== "md") {
      this.contextualBarEl.empty();
      this.contextualBarEl.addClass("gravity-hidden");
      return;
    }

    const reqId = ++this.contextualReqSeq;
    try {
      const { excludedReason, suggestions } =
        await this.plugin.getContextualSuggestionsForFile(file);
      if (reqId !== this.contextualReqSeq || !this.contextualBarEl.isConnected) return;

      this.contextualBarEl.empty();
      if (excludedReason || suggestions.length === 0) {
        this.contextualBarEl.addClass("gravity-hidden");
        return;
      }

      this.contextualBarEl.removeClass("gravity-hidden");
      const head = this.contextualBarEl.createDiv({ cls: "gravity-contextual-header" });
      head.createEl("span", {
        text: `Suggested links for ${file.basename}`,
        cls: "gravity-contextual-title",
      });

      const list = this.contextualBarEl.createDiv({ cls: "gravity-contextual-list" });
      for (const sug of suggestions.slice(0, 4)) {
        const row = list.createDiv({ cls: "gravity-contextual-row" });
        const info = row.createDiv({ cls: "gravity-contextual-info" });
        const link = info.createEl("a", {
          text: `[[${sug.title}]]`,
          cls: "gravity-note-link",
        });
        link.addEventListener("click", (e) => {
          e.preventDefault();
          void this.app.workspace.openLinkText(sug.targetPath, file.path, false);
        });
        info.createEl("span", {
          cls: "gravity-muted",
          text: ` · ${sug.reason} (${sug.source})`,
        });

        const proposeBtn = row.createEl("button", {
          cls: "gravity-btn-subtle",
          text: "Propose",
        });
        proposeBtn.addEventListener("click", () => {
          this.plugin.queueContextualLinkProposal(file.path, sug);
          proposeBtn.disabled = true;
          proposeBtn.setText("Queued");
        });
      }
    } catch {
      // Non-fatal; hide contextual panel on error
      if (reqId === this.contextualReqSeq) {
        this.contextualBarEl.empty();
        this.contextualBarEl.addClass("gravity-hidden");
      }
    }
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
