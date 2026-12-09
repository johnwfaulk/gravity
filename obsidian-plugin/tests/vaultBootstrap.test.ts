import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRAIN_CHAR_BUDGET,
  VaultMemoryManager,
  applyMemoryUpdatesToMarkdown,
  parseAllMemoryBullets,
} from "../src/memory/vaultBootstrap";
import { DEFAULT_SETTINGS } from "../src/types";

describe("VaultMemoryManager & governed brain updates", () => {
  it("starts with zero folders in the vault until actual learning is recorded", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-vault-"));
    const mgr = new VaultMemoryManager(vault, "gravity-agent", () => DEFAULT_SETTINGS);

    expect(mgr.hasBrainFile()).toBe(false);
    expect(fs.existsSync(path.join(vault, "_gravity"))).toBe(false);

    await mgr.applyMemoryUpdates([
      {
        action: "accept",
        section: "user_model",
        text: "Prefers flat notes at first until clusters form",
        origin: "user_explicit",
        sourceNote: "Welcome.md",
      },
    ]);

    expect(mgr.hasBrainFile()).toBe(true);
    const brain = mgr.readBrain();
    expect(brain).toContain("origin:user_explicit");
    expect(brain).toContain("[[Welcome]]");
  });

  it("enforces the 2,500-char budget and archives superseded or oldest bullets", () => {
    const updates = Array.from({ length: 40 }, (_, i) => ({
      action: "accept" as const,
      section: "active_focus" as const,
      text: `Long evolving focus item number ${i} with plenty of descriptive detail to trigger compaction`,
      origin: "vault_note" as const,
    }));

    const { markdown, archived } = applyMemoryUpdatesToMarkdown("", updates, new Date("2026-12-09T00:00:00Z"));
    expect(markdown.length).toBeLessThanOrEqual(BRAIN_CHAR_BUDGET);
    expect(archived.length).toBeGreaterThan(0);
    expect(markdown).toContain("item number 39");
  });

  it("supports revoking contradicted facts", () => {
    const initial = applyMemoryUpdatesToMarkdown(
      "",
      [
        {
          action: "accept",
          section: "user_model",
          text: "Likes daily folder splits",
          origin: "vault_note",
        },
      ],
      new Date("2026-12-09T00:00:00Z")
    ).markdown;

    const after = applyMemoryUpdatesToMarkdown(
      initial,
      [
        {
          action: "revoke",
          section: "user_model",
          text: "Likes daily folder splits",
          origin: "user_edit",
        },
      ],
      new Date("2026-12-09T00:00:00Z")
    );

    expect(after.markdown).not.toContain("Likes daily folder splits");
    expect(after.archived[0]).toContain("revoked");
  });

  it("parses memory bullets with origin, createdDate, expiry, pinned status, and sourceNote", () => {
    const md = [
      "# Gravity Brain",
      "",
      "## User Model",
      "- [2026-12-09 | origin:user_explicit | pinned | expires:never] Always use ISO dates (source: [[Preferences]])",
      "- [2026-12-01 | origin:user_edit | expires:2027-03-01] Prefers short link sections",
      "",
      "## Emerging Taxonomy",
      "- [2026-12-05 | origin:vault_note | expires:2027-03-05] Recipes cluster emerging",
    ].join("\n");

    const bullets = parseAllMemoryBullets(md);
    expect(bullets).toHaveLength(3);
    expect(bullets[0]).toMatchObject({
      section: "user_model",
      origin: "user_explicit",
      createdDate: "2026-12-09",
      expires: "never",
      pinned: true,
      text: "Always use ISO dates",
      sourceNote: "Preferences",
    });
    expect(bullets[1]).toMatchObject({
      section: "user_model",
      origin: "user_edit",
      createdDate: "2026-12-01",
      expires: "2027-03-01",
      pinned: false,
    });
    expect(bullets[2]).toMatchObject({
      section: "emerging_taxonomy",
      origin: "vault_note",
      createdDate: "2026-12-05",
      expires: "2027-03-05",
    });
  });

  it("supports editing, pinning, and deleting bullets logged as origin:user_explicit and exempts pinned bullets from TTL expiry", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-mem-ops-"));
    const mgr = new VaultMemoryManager(vault, "gravity-agent", () => DEFAULT_SETTINGS);

    const t0 = new Date("2026-01-01T00:00:00Z");
    const seeded = applyMemoryUpdatesToMarkdown(
      "",
      [
        {
          action: "accept",
          section: "user_model",
          text: "Keep links concise",
          origin: "vault_note",
        },
        {
          action: "accept",
          section: "user_model",
          text: "Temporary focus note",
          origin: "vault_note",
        },
      ],
      t0
    );
    fs.mkdirSync(mgr.getAgentDir(), { recursive: true });
    fs.writeFileSync(mgr.getBrainPath(), seeded.markdown, "utf8");

    // Edit first bullet -> becomes origin:user_explicit and logs audit
    const edited = await mgr.editMemoryBullet("user_model", 0, "Always keep links concise", t0);
    expect(edited.origin).toBe("user_explicit");
    expect(edited.text).toBe("Always keep links concise");

    // Pin first bullet -> expires:never
    const pinned = await mgr.togglePinMemoryBullet("user_model", 0, t0);
    expect(pinned.pinned).toBe(true);
    expect(pinned.expires).toBe("never");

    // Advance clock 1 year later and apply a new update -> unpinned expired bullet pruned, pinned bullet survives!
    const tFuture = new Date("2027-06-01T00:00:00Z");
    const afterExpiry = applyMemoryUpdatesToMarkdown(
      mgr.readBrain(),
      [
        {
          action: "accept",
          section: "active_focus",
          text: "Fresh focus",
          origin: "vault_note",
        },
      ],
      tFuture
    );
    expect(afterExpiry.markdown).toContain("Always keep links concise");
    expect(afterExpiry.markdown).not.toContain("Temporary focus note");
    expect(afterExpiry.archived.some((a) => a.includes("Temporary focus note"))).toBe(true);

    // Delete second bullet explicitly -> logged as origin:user_explicit
    await mgr.deleteMemoryBullet("user_model", 1, t0);
    const remaining = mgr.listMemoryBullets();
    expect(remaining.map((b) => b.text)).toEqual(["Always keep links concise"]);

    const audit = mgr.readMemoryAudit();
    expect(audit.map((a) => a.action)).toEqual(["edit", "pin", "delete"]);
    expect(audit.every((a) => a.origin === "user_explicit")).toBe(true);
  });

  it("teachRule stores always/never rules as origin:user_explicit with optional pinning", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-teach-"));
    const mgr = new VaultMemoryManager(vault, "gravity-agent", () => DEFAULT_SETTINGS);

    const b1 = await mgr.teachRule("use YYYY-MM-DD in meeting titles", "always", {
      sourceNote: "Meetings/2026-12-09.md",
      pinned: true,
      now: new Date("2026-12-09T00:00:00Z"),
    });
    const b2 = await mgr.teachRule("add hashtag spam to daily notes", "never", {
      now: new Date("2026-12-09T00:00:00Z"),
    });

    expect(b1.origin).toBe("user_explicit");
    expect(b1.text).toBe("Always: use YYYY-MM-DD in meeting titles");
    expect(b1.pinned).toBe(true);
    expect(b1.expires).toBe("never");
    expect(b1.sourceNote).toBe("Meetings/2026-12-09");

    expect(b2.origin).toBe("user_explicit");
    expect(b2.text).toBe("Never: add hashtag spam to daily notes");
    expect(b2.pinned).toBe(false);

    const brain = mgr.readBrain();
    expect(brain).toContain("origin:user_explicit | pinned | expires:never");
    expect(brain).toContain("Never: add hashtag spam to daily notes");
  });

  it("strictly enforces the 2.5 KB (2500 byte) core memory injection budget even with multi-byte UTF-8", () => {
    const updates = Array.from({ length: 50 }, (_, i) => ({
      action: "accept" as const,
      section: (i % 2 === 0 ? "user_model" : "active_focus") as "user_model" | "active_focus",
      text: `Preference #${i}: ☕ café résumé 日本語 — keep notes cleanly linked and concise`,
      origin: "user_explicit" as const,
      pinned: i < 5,
    }));

    const { markdown } = applyMemoryUpdatesToMarkdown(
      "",
      updates,
      new Date("2026-12-09T00:00:00Z")
    );
    const byteSize = Buffer.byteLength(markdown, "utf8");
    expect(byteSize).toBeLessThanOrEqual(BRAIN_CHAR_BUDGET);
    // Pinned bullets should be preserved over unpinned ones during compaction
    expect(markdown).toContain("Preference #0");
  });
});
