import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventJournal } from "../src/memory/eventJournal";

describe("EventJournal", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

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

  it("suppresses Gravity self-edits from triggering new unprocessed events and resumes after expiry", () => {
    vi.useFakeTimers();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-journal-sup-"));
    const journal = new EventJournal(tmp, () => [".obsidian", "_gravity"], 0);

    journal.suppressPath("Coffee/Espresso.md", 2000);
    journal.suppressPath("Espresso.md", 2000);
    journal.record("rename", "Coffee/Espresso.md", "Espresso.md");
    journal.record("modify", "Coffee/Espresso.md");
    journal.record("modify", "User Note.md");

    // Advance past suppression expiry -> future user edits to the same path are recorded
    vi.advanceTimersByTime(2500);
    journal.record("modify", "Coffee/Espresso.md");

    const { events } = journal.readUnprocessedEvents();
    expect(events.map((e) => e.path)).toEqual(["User Note.md", "Coffee/Espresso.md"]);
  });

  it("debounces rapid repeated modify events per file and coalesces create+modify", () => {
    vi.useFakeTimers();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-journal-debounce-"));
    const journal = new EventJournal(tmp, () => [], 500, { batchFlushMs: 100 });

    // Rapid repeated modifies on Note A (within 500ms window)
    for (let i = 0; i < 10; i++) {
      journal.record("modify", "Note A.md");
      vi.advanceTimersByTime(100);
    }

    // Create followed rapidly by modifies on Note B -> coalesces to single `create`
    journal.record("create", "Note B.md");
    vi.advanceTimersByTime(50);
    journal.record("modify", "Note B.md");
    vi.advanceTimersByTime(50);
    journal.record("modify", "Note B.md");

    // Before debounce completes, nothing written yet
    expect(fs.existsSync(path.join(tmp, "events.jsonl"))).toBe(false);

    // Advance past debounce + batch flush
    vi.advanceTimersByTime(700);

    const { events } = journal.readUnprocessedEvents();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ kind: "modify", path: "Note A.md" });
    expect(events[1]).toMatchObject({ kind: "create", path: "Note B.md" });
  });

  it("batches matured writes across multiple files into a single appendFileSync call", () => {
    vi.useFakeTimers();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-journal-batch-"));
    const appendSpy = vi.spyOn(fs, "appendFileSync");
    const journal = new EventJournal(tmp, () => [], 300, { batchFlushMs: 150 });

    journal.record("modify", "File 1.md");
    vi.advanceTimersByTime(20);
    journal.record("modify", "File 2.md");
    vi.advanceTimersByTime(20);
    journal.record("modify", "File 3.md");

    // All three per-file timers mature within 40ms of each other, inside the 150ms batch window
    vi.advanceTimersByTime(500);

    expect(appendSpy).toHaveBeenCalledTimes(1);
    const { events } = journal.readUnprocessedEvents();
    expect(events.map((e) => e.path)).toEqual(["File 1.md", "File 2.md", "File 3.md"]);
  });
});
