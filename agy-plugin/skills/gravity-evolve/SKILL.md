---
name: gravity-evolve
description: >-
  Run Gravity's closed-loop evolution cycle: analyze approved, edited, and
  rejected proposals in feedback history, update _gravity/brain.md with
  provenance and 90-day TTLs, compact superseded entries, and propose playbook
  refinements.
---

# Gravity Evolve (Closed-Loop Learning)

Use this skill to consolidate user feedback and implicit edits into Gravity's durable vault memory and playbooks.

## Procedure

1. **Gather Feedback & Edit Deltas:**
   - Read `_gravity/brain.md` and the latest entries in `_gravity/memory/feedback_log.md` (or `.obsidian/plugins/gravity-agent/state/feedback.jsonl`).
   - Pay special attention to:
     - `[REJECTED]` entries and user reasons (negative constraints—stop proposing these patterns).
     - `[REVERTED]` entries (user applied and then explicitly undid the change—treat as a distinct, high-signal regression indicator separate from `[REJECTED]`).
     - `[EDITED]` entries (PRELUDE-style implicit telemetry—diff what Gravity proposed vs. what the user actually applied to infer concrete style/structure rules).
     - `[APPROVED]` entries (positive reinforcement—confirms emerging taxonomy or workflow).
2. **Filter Poisoned Failures:**
   - Ignore transient CLI timeouts, file-not-found races, or one-off typos. Only distill durable, verified patterns.
3. **Update Governed Memory (`_gravity/brain.md`):**
   - Apply typed transitions: `accept` new facts, `revoke` or replace contradicted facts, `resolve` ambiguity.
   - Every bullet must carry `[YYYY-MM-DD | origin:<user_explicit|user_edit|vault_note> | expires:+90d]`.
   - Enforce the **2,500-character budget** on `_gravity/brain.md`; archive expired or superseded bullets to `_gravity/archive.md`.
   - If the vault grows large and `brain.md` consistently hits its cap with rich ontology + user profile data, graduate cleanly into `_gravity/memory/user_model.md` and `_gravity/memory/vault_ontology.md`.
4. **Propose Playbook Evolution:**
   - When 2+ consistent approvals/edits reveal a repeatable procedure, emit an `update-playbook` proposal targeting `_gravity/playbooks/<slug>.md` (keep `<= 3` focused sections, include clear exit criteria).
   - Never auto-activate a playbook without user approval.
5. **Version State (Optional Git):**
   - If `_gravity/` is inside a Git repo (or has its own `.git`), changes remain diffable and reversible.
