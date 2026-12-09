import { Component, MarkdownRenderer, Notice } from "obsidian";
import type GravityPlugin from "../main";
import { formatUsageSummary } from "../memory/vaultBootstrap";
import type { RunUsageMetrics } from "../types";

interface ChatMessage {
  role: "user" | "assistant" | "system";
  text: string;
  status?: string;
  usage?: RunUsageMetrics;
}

export class ChatTab {
  private container: HTMLElement;
  private plugin: GravityPlugin;
  private parentComponent: Component;
  private messages: ChatMessage[] = [];
  private conversationId = "";
  private includeActiveNote = true;
  private abortController: AbortController | null = null;

  private messagesEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private sendBtn!: HTMLButtonElement;
  private stopBtn!: HTMLButtonElement;
  private contextChipEl!: HTMLButtonElement;

  constructor(container: HTMLElement, plugin: GravityPlugin, parentComponent: Component) {
    this.container = container;
    this.plugin = plugin;
    this.parentComponent = parentComponent;
  }

  render(): void {
    this.container.empty();
    this.container.addClass("gravity-chat-tab");

    const topBar = this.container.createDiv({ cls: "gravity-chat-toolbar" });
    this.contextChipEl = topBar.createEl("button", {
      cls: `gravity-chip ${this.includeActiveNote ? "is-active" : ""}`,
      text: this.getContextChipLabel(),
    });
    this.contextChipEl.addEventListener("click", () => {
      this.includeActiveNote = !this.includeActiveNote;
      this.contextChipEl.toggleClass("is-active", this.includeActiveNote);
      this.contextChipEl.setText(this.getContextChipLabel());
    });

    const newSessionBtn = topBar.createEl("button", {
      cls: "gravity-btn-subtle",
      text: "New session",
    });
    newSessionBtn.addEventListener("click", () => {
      this.abortController?.abort();
      this.conversationId = "";
      this.messages = [];
      this.renderMessages();
      new Notice("Started a fresh Gravity session.");
    });

    this.messagesEl = this.container.createDiv({ cls: "gravity-chat-messages" });
    this.renderMessages();

    const quickRow = this.container.createDiv({ cls: "gravity-quick-actions" });
    const actions: Array<{ label: string; handler: () => void }> = [
      {
        label: "Synthesize vault",
        handler: () => void this.plugin.runSynthesisWithNotice(),
      },
      {
        label: "Find links for note",
        handler: () =>
          void this.submitPrompt(
            "Inspect the active note and suggest specific [[wikilinks]] to existing notes in this vault, explaining why each connection matters. Do not edit the note directly."
          ),
      },
      {
        label: "Evolve from feedback",
        handler: () => void this.plugin.runEvolutionWithNotice(),
      },
    ];
    for (const act of actions) {
      const btn = quickRow.createEl("button", { cls: "gravity-chip", text: act.label });
      btn.addEventListener("click", act.handler);
    }

    const composer = this.container.createDiv({ cls: "gravity-chat-composer" });
    this.inputEl = composer.createEl("textarea", {
      cls: "gravity-chat-input",
      attr: {
        rows: "3",
        placeholder: "Ask Gravity about your vault, ideas, or workflows... (Cmd/Ctrl+Enter to send)",
      },
    });
    this.inputEl.addEventListener("keydown", (evt) => {
      if ((evt.metaKey || evt.ctrlKey) && evt.key === "Enter") {
        evt.preventDefault();
        void this.handleSendClick();
      }
    });

    const btnRow = composer.createDiv({ cls: "gravity-composer-buttons" });
    this.stopBtn = btnRow.createEl("button", {
      cls: "gravity-btn-subtle gravity-hidden",
      text: "Stop",
    });
    this.stopBtn.addEventListener("click", () => {
      this.abortController?.abort();
    });

    this.sendBtn = btnRow.createEl("button", {
      cls: "mod-cta",
      text: "Send",
    });
    this.sendBtn.addEventListener("click", () => void this.handleSendClick());
  }

  refreshActiveNoteLabel(): void {
    if (this.contextChipEl) {
      this.contextChipEl.setText(this.getContextChipLabel());
    }
  }

  private getContextChipLabel(): string {
    const active = this.plugin.app.workspace.getActiveFile();
    if (!this.includeActiveNote) return "Active note: Off";
    if (!active) return "Context: Active note";
    const exclusion = this.plugin.isNoteExcluded(active);
    if (exclusion.excluded) {
      return `Context: Excluded (${exclusion.reason})`;
    }
    return `Context: ${active.basename}`;
  }

  private renderMessages(): void {
    this.messagesEl.empty();
    if (this.messages.length === 0) {
      const empty = this.messagesEl.createDiv({ cls: "gravity-empty-state" });
      empty.createEl("h4", { text: "Gravity is ready" });
      empty.createEl("p", {
        text: "Start writing notes anywhere—even with zero folders. Ask questions here, or run Synthesis to discover emerging links, clusters, and playbooks.",
      });
      return;
    }

    for (const msg of this.messages) {
      const bubble = this.messagesEl.createDiv({
        cls: `gravity-msg gravity-msg-${msg.role}`,
      });
      const header = bubble.createDiv({ cls: "gravity-msg-role" });
      header.setText(msg.role === "user" ? "You" : msg.role === "assistant" ? "Gravity" : "System");

      const body = bubble.createDiv({ cls: "gravity-msg-body" });
      if (msg.text) {
        void MarkdownRenderer.render(
          this.plugin.app,
          msg.text,
          body,
          this.plugin.app.workspace.getActiveFile()?.path ?? "",
          this.parentComponent
        );
      } else if (msg.status) {
        body.createEl("span", { cls: "gravity-status-pulse", text: msg.status });
      }
      if (msg.usage) {
        bubble.createEl("div", {
          cls: "gravity-resolved-meta",
          text: formatUsageSummary(msg.usage),
        });
      }
    }

    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  private async handleSendClick(): Promise<void> {
    const prompt = this.inputEl.value.trim();
    if (!prompt) return;
    this.inputEl.value = "";
    await this.submitPrompt(prompt);
  }

  async submitPrompt(userText: string): Promise<void> {
    if (this.abortController) {
      new Notice("Gravity is already responding. Click Stop to cancel.");
      return;
    }

    const vaultRoot = this.plugin.getVaultBasePath();
    if (!vaultRoot) {
      new Notice("Could not resolve local vault path.");
      return;
    }

    let fullPrompt = userText;
    if (this.includeActiveNote) {
      const activeFile = this.plugin.app.workspace.getActiveFile();
      if (activeFile && !this.plugin.isNoteExcluded(activeFile).excluded) {
        const content = await this.plugin.app.vault.cachedRead(activeFile);
        const clipped = content.length > 6000 ? content.slice(0, 6000) + "\n...(truncated)" : content;
        fullPrompt = `[Active Obsidian Note: ${activeFile.path}]\n${clipped}\n\n[User Request]\n${userText}`;
      }
    }

    this.messages.push({ role: "user", text: userText });
    const assistantMsg: ChatMessage = { role: "assistant", text: "", status: "Thinking..." };
    this.messages.push(assistantMsg);
    this.renderMessages();

    this.abortController = new AbortController();
    this.setBusy(true);

    try {
      const result = await this.plugin.bridge.sendChatTurn(fullPrompt, {
        cwd: vaultRoot,
        conversationId: this.conversationId || undefined,
        signal: this.abortController.signal,
        onEvent: (ev) => {
          if (ev.type === "init" && ev.conversationId) {
            this.conversationId = ev.conversationId;
          } else if (ev.type === "delta") {
            assistantMsg.text += ev.text;
            assistantMsg.status = undefined;
            this.renderMessages();
          } else if (ev.type === "status" && !assistantMsg.text) {
            assistantMsg.status = `${ev.stepType.replace(/_/g, " ")}...`;
            this.renderMessages();
          }
        },
      });

      if (result.conversationId) {
        this.conversationId = result.conversationId;
      }
      if (!assistantMsg.text && result.response) {
        assistantMsg.text = result.response;
      }
      if (result.usage) {
        assistantMsg.usage = result.usage;
        this.plugin.memory.recordRunUsage({
          ts: new Date().toISOString(),
          kind: "chat",
          promptChars: fullPrompt.length,
          responseChars: assistantMsg.text.length,
          ...result.usage,
        });
      }
      assistantMsg.status = undefined;
      this.renderMessages();
    } catch (err) {
      assistantMsg.status = undefined;
      assistantMsg.text =
        assistantMsg.text ||
        `Error: ${err instanceof Error ? err.message : String(err)}`;
      this.renderMessages();
    } finally {
      this.abortController = null;
      this.setBusy(false);
    }
  }

  private setBusy(busy: boolean): void {
    this.sendBtn.disabled = busy;
    this.stopBtn.toggleClass("gravity-hidden", !busy);
  }
}
