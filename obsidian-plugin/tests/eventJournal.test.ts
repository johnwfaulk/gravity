import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EventJournal } from "../src/memory/eventJournal";

describe("EventJournal", () => {
  it("ignores configured folders and tracks cursor watermarks", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-journal-"));
    const journal = new EventJournal(tmp, () => [".obsidian", "_gravity", ".trash"], 0);

    journal.record("create", "_gravity/brain.md");
    journal.record("modify", ".obsidian/workspace.json");
    journal.record("create", "Idea 1.md");
    journal.record("modify", "Idea 2.md");

    const first = journal.readUnprocessedEvents();
    expect(first.events.map((e) => e.path)).toEqual(["Idea 1.md", "Idea 2.md"]);
    expect(first.nextCursorLine).toBe(2);

    journal.advanceCursor(first.nextCursorLine);
    expect(journal.readUnprocessedEvents().events).toHaveLength(0);

    journal.record("create", "Idea 3.md");
    const second = journal.readUnprocessedEvents();
    expect(second.events.map((e) => e.path)).toEqual(["Idea 3.md"]);
  });

  it("suppresses Gravity self-edits from triggering new unprocessed events", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-journal-sup-"));
    const journal = new EventJournal(tmp, () => [".obsidian", "_gravity"], 0);

    journal.suppressPath("Coffee/Espresso.md", 5000);
    journal.suppressPath("Espresso.md", 5000);
    journal.record("rename", "Coffee/Espresso.md", "Espresso.md");
    journal.record("modify", "Coffee/Espresso.md");
    journal.record("modify", "User Note.md");

    const { events } = journal.readUnprocessedEvents();
    expect(events.map((e) => e.path)).toEqual(["User Note.md"]);
  });
});
