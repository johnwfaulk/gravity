---
name: gravity-recall
description: >-
  Deep vault and cross-session recall for Gravity: combine vault file search,
  _gravity/ memory, and Hermes Loop past-session transcripts to answer questions
  with grounded [[wikilinks]] and provenance.
---

# Gravity Recall

Use this skill when the user asks questions spanning their Obsidian vault, Gravity's learned memory, or prior Antigravity sessions.

## Procedure

1. **Check Local Vault Memory First:**
   - Read `_gravity/brain.md` (or `_gravity/memory/*`) for learned context, active focus, and vault conventions.
2. **Search the Active Vault:**
   - Use fast filesystem search (`grep_search` / `find_by_name`) or `obsidian search` when Obsidian is running to find relevant notes in the current vault.
   - Cite exact note names using Obsidian `[[Wikilinks]]`.
3. **Optional Cross-Session Recall (Hermes Loop):**
   - When the user references a past conversation or decision outside the vault, invoke `~/.gemini/config/plugins/hermes-loop/skills/hermes-loop/scripts/search_sessions.py "<query>"` if installed.
4. **Keep Boundaries Clean:**
   - Distinguish between vault facts, Gravity memory, and external/clipped sources.
   - Offer concrete follow-up proposals if gaps or missing connections surface.
