# Obsidian Vault Architecture & File-Handling Catalog

Consult this reference during synthesis and evolution so structural proposals stay intentional, coherent, and grounded in proven Obsidian patterns rather than ad-hoc folder sprawl.

**Flexible, never rigid (hybrids welcome):** Treat these patterns as building blocks, not strict rules. Most real vaults evolve into natural hybrids (e.g., *Emergent Topic Clusters + Chronological Meetings + Flat Standalone Notes*, or *PARA for work + Zettelkasten for reading*). Never force a note into a bucket just to satisfy a textbook methodology—follow the user's actual habits, explain how the vault is shaping up in `vaultShapeInsight`, and record the evolving hybrid pattern in `_gravity/brain.md`.

---

## 1. Proven Vault Architectures

| Pattern | Best Signal / When It Fits | Folder Shape | Linking & Metadata Strategy | Avoid When |
|---|---|---|---|---|
| **Flat / Link-First** | `< 25` notes, associative thinking, creative brainstorming, mixed personal notes | Zero folders (or 1–2 broad buckets max) | Rely on inline `[[wikilinks]]`, light tags, and 1–2 hub MOCs | Large multi-project operational vaults where filenames collide |
| **Emergent Topic Clusters** | Flat notes organically forming clear clusters (`3+` durable notes per topic, e.g., `Coffee/`, `Meetings/`, `Health/`) | Shallow top-level topic folders (`<= 2` levels deep); standalone notes stay at root | Inline `[[wikilinks]]` across clusters + optional MOC once a cluster reaches `6+` notes | Topic only has 1–2 notes (never create single-note folders) |
| **PARA (Projects / Areas / Resources / Archive)** | Mix of deadline-driven active work (`Projects/`), ongoing responsibilities (`Areas/`), and reference material (`Resources/`) | `Projects/`, `Areas/`, `Resources/`, `Archive/` (introduced lazily—only create the buckets the user actually has notes for) | Project notes link to related resources; completed projects move cleanly to `Archive/` | Pure research or creative-writing vaults without deadline-driven projects |
| **LYT / MOC-Driven (Maps of Content)** | Heavy research, synthesis, or multi-domain knowledge (`30+` notes) | Minimal folders (`Atlas/` or `MOCs/`, `Sources/`, `Calendar/`) or flat root | Curated MOC hub notes grouping links with brief context; notes can belong to multiple MOCs without duplicating files | Small vaults where an empty MOC adds navigation overhead |
| **Zettelkasten / Atomic Notes** | Deep reading, book distillation, original essays | `Fleeting/` (optional), `Literature/` (source summaries), `Permanent/` (atomic own-words notes) | Dense bidirectional `[[wikilinks]]`, source citations in frontmatter, one idea per note | Operational checklists, meeting logs, or quick reference tables |
| **Chronological / Dated Logs** | Recurring syncs, journals, reviews (`YYYY-MM-DD Topic.md`) | `Meetings/` and/or `Daily/` (only once `3+` dated notes exist) | ISO-dated filenames (`YYYY-MM-DD ...`), consistent lightweight sections (`Decisions`, `Action Items`), linking out to durable topic/project notes | Timeless reference notes or evergreens |

---

## 2. File-Handling & Structural Guardrails

1. **Shallow depth (`<= 2` levels):** Prefer `Folder/Note.md` over deep trees like `Areas/Personal/Hobbies/Coffee/Espresso/Note.md`. Use links and MOCs for cross-cutting dimensions instead of nested folders.
2. **Critical mass before folders:** Require at least **3 durable notes** sharing a clear topic or workflow before proposing a new folder. Leave genuine standalone notes at the vault root.
3. **Link-safe mutations only:** Always move files via Obsidian's `move` operation (`renameFile`) so internal `[[wikilinks]]` update automatically.
4. **No duplicate H1 titles:** Never repeat a note's filename as `# Title` at the top of a note or MOC (Obsidian's inline title renders the filename).
5. **Properties vs. folders vs. links:**
   - Use **folders** for mutually exclusive *location/workflow* buckets (e.g., `Meetings/`, `Archive/`, `Coffee/`).
   - Use **`[[wikilinks]]`** for associative connections across notes and clusters—prefer inline links in prose plus a concise `## Related` section when notes strongly reinforce each other so Obsidian's Backlinks pane and Graph View stay rich and bidirectional.
   - Use **YAML frontmatter properties** (`status`, `type`, `tags`, `date`, `related`) for structured metadata that Obsidian Bases or Dataview can filter—only introduce properties when a clear repeated schema emerges.
6. **Emergent Templates (`Templates/<Name>.md`):**
   - Only propose a reusable template (`create-template`) once `3+` notes share a recurring structure (e.g., Meeting Sync, Book Note, Recipe/Brew Log, Workout Log).
   - Use native Obsidian template placeholders (`{{date}}`, `{{time}}`), lightweight YAML frontmatter (`type`, `tags`, `related: []`), no duplicate `# Title` H1, and a short `## Related` links footer so every new note starts graph-connected.
7. **Archive, never delete:** Propose moving stale/completed project notes to `Archive/` rather than deleting user content.
8. **Batch-complete, then converge:** When a user approves a folder pattern, finish migrating remaining clear cluster members cleanly—then **stop**.

---

## 3. Convergence Rule (Anti-Busywork)

Return `proposals: []` whenever:
- The vault's existing folders, links, and playbooks already cover the current notes cleanly.
- No new meaningful user notes or edits have accumulated since the last synthesis.
- Remaining ideas are minor stylistic tweaks, low-confidence guesses (`< 0.75`), or redundant with already-pending proposals.

A settled vault returning `0` proposals is a **success state**, not a failure.
