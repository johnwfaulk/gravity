# Gravity — Self-Evolving Obsidian Agent

Gravity is a **universal, vault-agnostic** Obsidian plugin + Antigravity backend (`agy-plugin`) that starts with **zero required folders** and organically evolves structure, links, memory, and playbooks as you write.

## How It Works

1. **Zero-Folder Start:** Enable Gravity in *any* Obsidian vault (empty or existing). Internal telemetry (`events.jsonl`, `proposals.json`, `feedback.jsonl`) lives quietly in `.obsidian/plugins/gravity-agent/state/`. Visible `_gravity/brain.md` is created lazily only when Gravity learns something durable.
2. **Observe (Fast Path):** Vault watchers debounce note creates/edits/renames while live chat stays fast and prefix-cacheable under a `<= 2.5 KB` core memory budget injected automatically by the global `gravity-obsidian` Antigravity `SessionStart` hook.
3. **Synthesize (Sleep-Time Consolidation):** On-demand or on schedule (`manual`, `hourly`, `daily`), Gravity inspects recent changes and queues reviewable proposals—wikilinks, frontmatter, MOCs, link-safe folder creation + moves (`create-folder-and-move`), or focused playbooks (`<= 3` sections)—without silently modifying your notes.
4. **Learn & Evolve (Closed Loop):**
   - **Approve / Reject (with reason)** logs directly to Gravity's feedback history.
   - **Implicit Edit Telemetry (PRELUDE):** Edit any proposal inline before clicking **Approve (edited)**—Gravity captures the before/after diff and distills your exact preference during Evolution.
   - **Governed Memory & Safety:** Every memory bullet carries provenance (`origin:user_explicit | user_edit | vault_note`) and a 90-day TTL, compacts automatically to `_gravity/archive.md`, optionally Git-commits `_gravity/`, and prevents clipped/untrusted notes from promoting instructions into rules.

## Setup

```bash
# 1. Install plugin dependencies & build distributable bundle (obsidian-plugin/dist/)
npm run install:plugin
npm run build

# 2. Run all automated tests (TypeScript + Python hook)
npm test

# 3. Install the global Antigravity backend plugin (once — works across all vaults)
npm run install:agy-plugin

# 4. Link Gravity into any Obsidian vault (or copy obsidian-plugin/dist/ into <vault>/.obsidian/plugins/gravity-agent)
npm run link:vault -- "/path/to/any/obsidian-vault"
```

Then open that vault in Obsidian, go to **Settings → Community Plugins**, enable **Gravity Agent**, and click the ✨ ribbon icon.
