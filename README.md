# Gravity — Self-Evolving Obsidian Agent

Gravity is a **universal, vault-agnostic** Obsidian plugin + Antigravity backend (`agy-plugin`) that starts with **zero required folders** and organically evolves structure, links, memory, and playbooks as you write.

> **Desktop-only requirement:** Gravity is a **desktop-only** Obsidian plugin (`isDesktopOnly: true`). It requires Obsidian's `FileSystemAdapter` to read/write local plugin state, snapshots, and invoke the local `agy` CLI. Obsidian Mobile is not supported.

## How It Works

1. **Zero-Folder Start:** Enable Gravity in *any* desktop Obsidian vault (empty or existing). Internal telemetry (`events.jsonl`, `proposals.json`, `feedback.jsonl`, `usage.jsonl`, and pre-apply `snapshots/`) lives quietly in `.obsidian/plugins/gravity-agent/state/`. Visible `_gravity/brain.md` is created lazily only when Gravity learns something durable.
2. **Observe (Fast Path):** Vault watchers debounce note creates/edits/renames strictly per file, batch disk writes, and suppress Gravity's own edits (`suppressPath`) while live chat stays fast and prefix-cacheable under a strict `<= 2.5 KB` (`2,500` UTF-8 bytes) core memory budget injected automatically by the global `gravity-obsidian` Antigravity `SessionStart` hook.
3. **Synthesize & Local Vault Analysis:** On-demand or on schedule (`manual`, `hourly`, `daily`), Gravity inspects recent changes and queues reviewable proposals—wikilinks, frontmatter, MOCs, link-safe folder creation + moves (`create-folder-and-move` with pre-approval inbound link, embed, and attachment impact analysis), orphan connections (`connect-orphan`), duplicate/near-duplicate review (`merge-or-link-duplicate`, never auto-merged), stale linked notes (`review-stale`), templates, or focused playbooks (`<= 3` sections)—without ever modifying your notes without explicit approval.
4. **Safe, Reversible Execution:**
   - Every proposal snapshots affected notes (content and path) to `.obsidian/plugins/gravity-agent/state/snapshots/<id>.json` before writing, moving, creating, or patching.
   - Click **Undo** on any applied proposal in the sidebar to restore its original content/path (using `fileManager.renameFile` for moves) and log a distinct `reverted` feedback signal.
   - Use **Dry Run** to preview proposals without queueing or writing anything, and **Preview payload** to inspect the exact notes, metadata, and prompt before sending anything to the model.
5. **Visible, Governable Memory & Adaptive Learning:**
   - **What Gravity knows** sidebar tab lists every memory bullet with its origin (`user_explicit | user_edit | vault_note`), created date, expiry, and current injection budget size (`bytes / 2,500`). Edit, delete, or **Pin** (exempt from 90-day TTL expiry) any bullet inline; all user edits/deletes are logged as `origin:user_explicit`.
   - **Learning Stats & Noise Reduction:** Tracks rolling 30-day approval rates per proposal type (`approved`, `edited`, `rejected`, `reverted`), suppresses or down-ranks consistently low-approval types with UI explanations, caps visible pending proposals to the top `N` ranked by estimated value, and expires unactioned proposals after a configurable period.
   - **Contextual Link Suggestions:** Opening or finishing edits on a note surfaces suggested links to existing notes in the sidebar using a fast local pass first, calling the model only when needed.
   - **Origin-Bound Safety:** Clipped web articles and untrusted notes are treated strictly as data and are never promoted into memory rules or playbooks.

## Commands

| Command | Description |
| --- | --- |
| **Open Gravity Sidebar** | Opens the Gravity sidebar (`Chat`, `Proposals`, `What Gravity knows`, `Brain`). |
| **Synthesize Recent Notes** | Runs vault synthesis and queues high-signal proposals for review. |
| **Dry-Run Synthesis (Preview Without Queueing)** | Runs synthesis and displays a preview modal of what would have been proposed without queueing proposals, saving memory, or advancing the event cursor. |
| **Preview Next Synthesis Payload** | Opens a read-only modal showing the exact notes, exclusion count, estimated tokens, and prompt text for the next synthesis run. |
| **Propose Links, Backlinks & Templates** | Runs synthesis focused on weaving `[[wikilinks]]`, backlinks, and reusable `Templates/`. |
| **Evolve Memory & Playbooks** | Consolidates approvals, edits, rejections, and reverts into `_gravity/brain.md` and optional playbook updates. |
| **Review Pending Proposals** | Opens the sidebar directly to the Proposals tab. |
| **Teach Gravity** | Opens a modal pre-filled with your active editor selection so you can store an **"Always do this"** or **"Never do this"** rule as `origin:user_explicit` (with optional pinning). |
| **Find Orphan Notes & Propose Links** | Fast local scan for notes with zero inbound and zero outbound links, proposing links or a MOC. |
| **Find Duplicate or Near-Duplicate Notes** | Fast local scan for duplicate or near-duplicate notes, proposing cross-links or manual merge review (never auto-merges). |
| **Find Stale Notes Linked from Active Notes** | Fast local scan surfacing long-untouched notes still linked from recently active notes. |

## Settings

### Privacy & Exclusions
- **Ignored folders** (`ignoredFolders`, default `.obsidian, .trash, _gravity`): Comma-separated folder prefixes excluded from the event journal, synthesis, chat active-note context, and contextual suggestions.
- **Excluded tags** (`ignoredTags`, default `#private`): Comma-separated tags (e.g. `#private, #confidential`). Notes carrying these tags in frontmatter or body (including nested tags like `#private/journal`) are excluded from observation, synthesis, chat context, and suggestions.

### Antigravity Backend & Synthesis
- **Antigravity CLI path** (`agyPath`): Absolute path to the `agy` binary (with a **Test** connection button).
- **Model override** (`model`): Optional model name passed to `agy --model`.
- **Reasoning effort** (`effort`): `low`, `medium`, or `high` passed to `agy --effort`.
- **Agent folder name** (`agentFolder`, default `_gravity`): Folder created lazily only when durable memory or digests are saved.
- **Background synthesis cadence** (`synthesisMode`): `manual`, `hourly`, or `daily`.
- **Dry-run synthesis mode** (`dryRun`, default `false`): When enabled, synthesis previews results without queueing proposals or writing state.
- **Max pending proposals shown** (`maxPendingProposals`, default `10`): Ranks pending proposals by estimated value and shows only the top `N`.
- **Proposal expiry (days)** (`proposalExpiryDays`, default `14`): Unactioned pending proposals (including lower-ranked overflow) expire automatically after this many days.
- **Stale note threshold (days)** (`staleNoteDays`, default `90`): Minimum untouched age before a note linked from active notes is surfaced as stale.
- **Contextual link suggestions** (`contextualSuggestions`, default `true`): Shows suggested links in the sidebar when you open or finish editing a note.
- **Contextual suggestions model fallback** (`contextualModelFallback`, default `true`): Calls the model for contextual link suggestions only when the local pass finds no matches on a substantive note.
- **Learning mode (Obsidian tips)** (`learningMode`, default `false`): Adds a one-sentence plain-language explanation to every proposal describing why the link, template, folder, or frontmatter change helps, written for someone learning Obsidian.
- **Git-version agent memory** (`enableGitVersioning`, default `false`): Automatically commits `_gravity/` updates when `_gravity/` is a Git repository.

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

Then open that vault in desktop Obsidian, go to **Settings → Community Plugins**, enable **Gravity Agent**, and click the ✨ ribbon icon.
