import { describe, expect, it } from "vitest";
import { AgyStreamParser, extractStructuredJson } from "../src/bridge/streamParser";

describe("AgyStreamParser", () => {
  it("parses real agy 1.5.27 stream-json events across split chunks", () => {
    const parser = new AgyStreamParser();

    const chunk1 =
      '{"event":"init","conversation_id":"conv-123","init":{"cwd":"/vault"}}\n' +
      '{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"agent_resp';
    const chunk2 =
      'onse","text_delta":"Hello "}}\n' +
      '{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"agent_response","text_delta":"world"}}\n' +
      '{"event":"result","result":{"conversation_id":"conv-123","status":"SUCCESS","response":"Hello world","duration_seconds":1.2}}\n';

    const events = [...parser.push(chunk1), ...parser.push(chunk2), ...parser.flush()];
    expect(events).toHaveLength(4);
    expect(events[0]).toEqual({ type: "init", conversationId: "conv-123", cwd: "/vault" });
    expect(events[1]).toEqual({ type: "delta", text: "Hello ", stepIndex: 2 });
    expect(events[2]).toEqual({ type: "delta", text: "world", stepIndex: 2 });
    expect(events[3]).toMatchObject({
      type: "result",
      conversationId: "conv-123",
      status: "SUCCESS",
      response: "Hello world",
    });
  });

  it("ignores non-JSON log lines and handles ERROR results", () => {
    const parser = new AgyStreamParser();
    const events = parser.push(
      'error: invalid model\n{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"bad model"}}\n'
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "result",
      status: "ERROR",
      error: "bad model",
    });
  });
});

describe("extractStructuredJson", () => {
  it("unwraps agy result.response containing fenced JSON", () => {
    const stdout = JSON.stringify({
      event: "result",
      result: {
        status: "SUCCESS",
        response: '```json\n{"summary":"ok","digestMarkdown":"# Hi","proposals":[],"memoryUpdates":[]}\n```',
      },
    });
    const parsed = extractStructuredJson<{ summary: string }>(stdout);
    expect(parsed.summary).toBe("ok");
  });

  it("extracts verified agy 1.5.27 top-level structured_output envelope", () => {
    const stdout = JSON.stringify({
      conversation_id: "15f2c161-14b0-4384-81bf-af72c7507238",
      status: "SUCCESS",
      response: '{"digestMarkdown":"# Smoke","memoryUpdates":[],"proposals":[],"summary":"Smoke OK"}\n',
      structured_output: {
        digestMarkdown: "# Smoke",
        memoryUpdates: [],
        proposals: [],
        summary: "Smoke OK",
      },
    });
    const parsed = extractStructuredJson<{ summary: string; proposals: unknown[] }>(stdout);
    expect(parsed.summary).toBe("Smoke OK");
    expect(parsed.proposals).toEqual([]);
  });

  it("throws when agy reports ERROR status", () => {
    const stdout = JSON.stringify({
      result: { status: "ERROR", error: "quota exceeded" },
    });
    expect(() => extractStructuredJson(stdout)).toThrow(/quota exceeded/);
  });
});
