import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type GravityPlugin from "./main";
import type { EffortLevel, SynthesisMode } from "./types";

export class GravitySettingTab extends PluginSettingTab {
  plugin: GravityPlugin;

  constructor(app: App, plugin: GravityPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Gravity Agent Settings" });
    containerEl.createEl("p", {
      text: "Gravity runs natively in whichever Obsidian vault you open—starting with zero upfront folders and evolving organically as you write.",
      cls: "setting-item-description",
    });

    // Prominent Privacy & Exclusions section
    containerEl.createEl("h3", { text: "Privacy & Exclusions" });

    new Setting(containerEl)
      .setName("Ignored folders")
      .setDesc(
        "Comma-separated folder prefixes completely excluded from the event journal, synthesis, active-note chat context, and suggestions."
      )
      .addText((text) =>
        text
          .setPlaceholder(".obsidian, .trash, _gravity, Private")
          .setValue(this.plugin.settings.ignoredFolders.join(", "))
          .onChange(async (value) => {
            this.plugin.settings.ignoredFolders = value
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Excluded tags")
      .setDesc(
        "Comma-separated tags (e.g. #private, #confidential). Notes with these tags in frontmatter or body are never observed, synthesized, or attached to chat."
      )
      .addText((text) =>
        text
          .setPlaceholder("#private, #confidential")
          .setValue(this.plugin.settings.ignoredTags.join(", "))
          .onChange(async (value) => {
            this.plugin.settings.ignoredTags = value
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "Antigravity Backend & Synthesis" });

    new Setting(containerEl)
      .setName("Antigravity CLI path")
      .setDesc("Absolute path to the `agy` binary (Obsidian on macOS often omits ~/.local/bin from PATH).")
      .addText((text) =>
        text
          .setPlaceholder("/Users/you/.local/bin/agy")
          .setValue(this.plugin.settings.agyPath)
          .onChange(async (value) => {
            this.plugin.settings.agyPath = value.trim() || "agy";
            await this.plugin.saveSettings();
          })
      )
      .addButton((btn) =>
        btn.setButtonText("Test").onClick(async () => {
          btn.setDisabled(true);
          btn.setButtonText("Checking...");
          try {
            const version = await this.plugin.bridge.testConnection();
            new Notice(`Gravity connected to agy ${version}`);
          } catch (err) {
            new Notice(`agy check failed: ${err instanceof Error ? err.message : String(err)}`);
          } finally {
            btn.setDisabled(false);
            btn.setButtonText("Test");
          }
        })
      );

    new Setting(containerEl)
      .setName("Model override (optional)")
      .setDesc("Leave blank to use your default Antigravity CLI model.")
      .addText((text) =>
        text
          .setPlaceholder("Default agy model")
          .setValue(this.plugin.settings.model)
          .onChange(async (value) => {
            this.plugin.settings.model = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Reasoning effort")
      .setDesc("Effort level passed to `agy --effort`.")
      .addDropdown((drop) =>
        drop
          .addOption("low", "Low (fastest)")
          .addOption("medium", "Medium (balanced)")
          .addOption("high", "High (deepest)")
          .setValue(this.plugin.settings.effort)
          .onChange(async (value) => {
            this.plugin.settings.effort = value as EffortLevel;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Agent folder name")
      .setDesc("Created lazily only once Gravity learns something worth saving (zero-folder start).")
      .addText((text) =>
        text
          .setPlaceholder("_gravity")
          .setValue(this.plugin.settings.agentFolder)
          .onChange(async (value) => {
            this.plugin.settings.agentFolder = value.trim() || "_gravity";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Background synthesis cadence")
      .setDesc("Controls how often sleep-time consolidation runs when new vault changes accumulate.")
      .addDropdown((drop) =>
        drop
          .addOption("manual", "Manual only")
          .addOption("hourly", "Hourly (when changes exist)")
          .addOption("daily", "Daily (when changes exist)")
          .setValue(this.plugin.settings.synthesisMode)
          .onChange(async (value) => {
            this.plugin.settings.synthesisMode = value as SynthesisMode;
            await this.plugin.saveSettings();
            this.plugin.scheduler.reschedule();
          })
      );

    new Setting(containerEl)
      .setName("Dry-run synthesis mode")
      .setDesc("When enabled, synthesis previews what would be proposed without queueing proposals, saving memory, or advancing the event cursor.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.dryRun)
          .onChange(async (value) => {
            this.plugin.settings.dryRun = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Max pending proposals shown")
      .setDesc("Rank pending proposals by estimated value and display only the top N (default 10).")
      .addText((text) =>
        text
          .setPlaceholder("10")
          .setValue(String(this.plugin.settings.maxPendingProposals))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            this.plugin.settings.maxPendingProposals =
              Number.isFinite(parsed) && parsed >= 1 ? parsed : 10;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Proposal expiry (days)")
      .setDesc("Unactioned pending proposals (including lower-ranked overflow) expire after this many days.")
      .addText((text) =>
        text
          .setPlaceholder("14")
          .setValue(String(this.plugin.settings.proposalExpiryDays))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            this.plugin.settings.proposalExpiryDays =
              Number.isFinite(parsed) && parsed >= 1 ? parsed : 14;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Stale note threshold (days)")
      .setDesc("Notes untouched for at least this many days that are still linked from recently active notes are surfaced for review.")
      .addText((text) =>
        text
          .setPlaceholder("90")
          .setValue(String(this.plugin.settings.staleNoteDays))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            this.plugin.settings.staleNoteDays =
              Number.isFinite(parsed) && parsed >= 7 ? parsed : 90;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Contextual link suggestions")
      .setDesc("When you open or finish editing a note, show suggested links to existing notes in the sidebar (cheap local pass first).")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.contextualSuggestions)
          .onChange(async (value) => {
            this.plugin.settings.contextualSuggestions = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Contextual suggestions model fallback")
      .setDesc("Only call the model for contextual link suggestions when the fast local pass finds no matches on a substantive note.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.contextualModelFallback)
          .onChange(async (value) => {
            this.plugin.settings.contextualModelFallback = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Learning mode (Obsidian tips)")
      .setDesc(
        "Show a one-sentence plain-language explanation on every proposal describing why the link, template, folder, or frontmatter change helps, written for someone learning Obsidian."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.learningMode)
          .onChange(async (value) => {
            this.plugin.settings.learningMode = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Git-version agent memory")
      .setDesc("Automatically commit `_gravity/` updates if `_gravity/` is initialized as a Git repo.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableGitVersioning)
          .onChange(async (value) => {
            this.plugin.settings.enableGitVersioning = value;
            await this.plugin.saveSettings();
          })
      );
  }
}
