import type { AgyStreamEvent, RunUsageMetrics } from "../types";

function readNumber(obj: Record<string, unknown> | undefined, keys: string[]): number | undefined {
  if (!obj) return undefined;
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return undefined;
}

export function extractUsageMetrics(
  envelope: Record<string, unknown> | undefined
): RunUsageMetrics | undefined {
  if (!envelope || typeof envelope !== "object") return undefined;

  const nestedResult =
    envelope.result && typeof envelope.result === "object"
      ? (envelope.result as Record<string, unknown>)
      : undefined;
  const usageObj =
    (envelope.usage && typeof envelope.usage === "object"
      ? (envelope.usage as Record<string, unknown>)
      : undefined) ??
    (nestedResult?.usage && typeof nestedResult.usage === "object"
      ? (nestedResult.usage as Record<string, unknown>)
      : undefined) ??
    (envelope.token_usage && typeof envelope.token_usage === "object"
      ? (envelope.token_usage as Record<string, unknown>)
      : undefined) ??
    (nestedResult?.token_usage && typeof nestedResult.token_usage === "object"
      ? (nestedResult.token_usage as Record<string, unknown>)
      : undefined);

  const inputTokens =
    readNumber(usageObj, ["input_tokens", "prompt_tokens", "inputTokens", "promptTokens"]) ??
    readNumber(nestedResult, ["input_tokens", "prompt_tokens"]) ??
    readNumber(envelope, ["input_tokens", "prompt_tokens"]);
  const outputTokens =
    readNumber(usageObj, ["output_tokens", "completion_tokens", "outputTokens", "completionTokens"]) ??
    readNumber(nestedResult, ["output_tokens", "completion_tokens"]) ??
    readNumber(envelope, ["output_tokens", "completion_tokens"]);
  const rawTotal =
    readNumber(usageObj, ["total_tokens", "totalTokens"]) ??
    readNumber(nestedResult, ["total_tokens"]) ??
    readNumber(envelope, ["total_tokens"]);
  const totalTokens =
    rawTotal ??
    (inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : undefined);
  const estimatedCostUsd =
    readNumber(usageObj, ["cost_usd", "total_cost_usd", "estimated_cost_usd", "costUsd"]) ??
    readNumber(nestedResult, ["cost_usd", "total_cost_usd", "estimated_cost_usd"]) ??
    readNumber(envelope, ["cost_usd", "total_cost_usd", "estimated_cost_usd"]);
  const durationSeconds =
    readNumber(nestedResult, ["duration_seconds", "durationSeconds"]) ??
    readNumber(envelope, ["duration_seconds", "durationSeconds"]);
  const model =
    (typeof usageObj?.model === "string" ? usageObj.model : undefined) ??
    (typeof nestedResult?.model === "string" ? nestedResult.model : undefined) ??
    (typeof envelope.model === "string" ? envelope.model : undefined);

  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined &&
    estimatedCostUsd === undefined &&
    durationSeconds === undefined
  ) {
    return undefined;
  }

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(estimatedCostUsd !== undefined ? { estimatedCostUsd } : {}),
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    ...(model ? { model } : {}),
    estimated: false,
  };
}

/**
 * Line-buffered NDJSON parser for `agy --output-format stream-json`.
 *
 * Verified agy 1.5.27 wire format:
 * - {"event":"init","conversation_id":"...","init":{"cwd":"..."}}
 * - {"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE"|"DONE","step_type":"agent_response","text_delta":"..."}}
 * - {"event":"result","result":{"conversation_id":"...","status":"SUCCESS"|"ERROR","response":"...","error":"...","duration_seconds":...}}
 */
export class AgyStreamParser {
  private buffer = "";

  push(chunk: string): AgyStreamEvent[] {
    this.buffer += chunk;
    const events: AgyStreamEvent[] = [];

    let newlineIdx = this.buffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const line = this.buffer.slice(0, newlineIdx).trim();
      this.buffer = this.buffer.slice(newlineIdx + 1);
      if (line.length > 0) {
        const parsed = this.parseLine(line);
        if (parsed) {
          events.push(parsed);
        }
      }
      newlineIdx = this.buffer.indexOf("\n");
    }

    return events;
  }

  flush(): AgyStreamEvent[] {
    const remaining = this.buffer.trim();
    this.buffer = "";
    if (!remaining) return [];
    const parsed = this.parseLine(remaining);
    return parsed ? [parsed] : [];
  }

  private parseLine(line: string): AgyStreamEvent | null {
    if (!line.startsWith("{")) {
      return null;
    }

    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return null;
    }

    const eventType = raw.event;
    if (eventType === "init") {
      const initObj = (raw.init ?? {}) as Record<string, unknown>;
      return {
        type: "init",
        conversationId: String(raw.conversation_id ?? ""),
        cwd: typeof initObj.cwd === "string" ? initObj.cwd : undefined,
      };
    }

    if (eventType === "step_update") {
      const su = (raw.step_update ?? {}) as Record<string, unknown>;
      const stepType = String(su.step_type ?? "unknown");
      const state = String(su.state ?? "");
      const stepIndex = typeof su.step_index === "number" ? su.step_index : undefined;

      if (typeof su.text_delta === "string" && su.text_delta.length > 0) {
        return {
          type: "delta",
          text: su.text_delta,
          stepIndex,
        };
      }

      return {
        type: "status",
        stepType,
        state,
        stepIndex,
      };
    }

    if (eventType === "result") {
      const res = (raw.result ?? {}) as Record<string, unknown>;
      const status = res.status === "SUCCESS" ? "SUCCESS" : "ERROR";
      const usage = extractUsageMetrics(raw);
      return {
        type: "result",
        conversationId: String(res.conversation_id ?? raw.conversation_id ?? ""),
        status,
        response: typeof res.response === "string" ? res.response : "",
        error: typeof res.error === "string" && res.error ? res.error : undefined,
        durationSeconds:
          typeof res.duration_seconds === "number" ? res.duration_seconds : undefined,
        ...(usage ? { usage } : {}),
      };
    }

    return null;
  }
}

/**
 * Extracts a structured JSON payload AND optional bridge usage metrics from
 * `agy -p ... --output-format json --json-schema ...`.
 */
export function extractStructuredJsonWithUsage<T>(rawStdout: string): {
  data: T;
  usage?: RunUsageMetrics;
} {
  const trimmed = rawStdout.trim();
  if (!trimmed) {
    throw new Error("Empty output from agy structured job.");
  }

  // Try direct JSON parse first
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      const usage = extractUsageMetrics(parsed);
      if (parsed.status === "ERROR") {
        throw new Error(String(parsed.error ?? "agy returned ERROR status"));
      }
      if (parsed.structured_output && typeof parsed.structured_output === "object") {
        return { data: parsed.structured_output as T, ...(usage ? { usage } : {}) };
      }
      if ("result" in parsed && parsed.result && typeof parsed.result === "object") {
        const res = parsed.result as Record<string, unknown>;
        if (res.status === "ERROR") {
          throw new Error(String(res.error ?? "agy returned ERROR status"));
        }
        if (res.structured_output && typeof res.structured_output === "object") {
          return { data: res.structured_output as T, ...(usage ? { usage } : {}) };
        }
        if (typeof res.response === "string") {
          return { data: parsePossiblyFencedJson<T>(res.response), ...(usage ? { usage } : {}) };
        }
      }
      if (typeof parsed.response === "string") {
        return { data: parsePossiblyFencedJson<T>(parsed.response), ...(usage ? { usage } : {}) };
      }
      return { data: parsed as T, ...(usage ? { usage } : {}) };
    }
    return { data: parsed as T };
  } catch (err) {
    // Fallback: parse last JSON line if stdout included warnings before JSON
    const lines = trimmed.split("\n").map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].startsWith("{")) {
        const parsed = JSON.parse(lines[i]) as Record<string, unknown>;
        const usage = extractUsageMetrics(parsed);
        if (parsed && typeof parsed === "object" && "result" in parsed) {
          const res = parsed.result as Record<string, unknown>;
          if (res.status === "ERROR") {
            throw new Error(String(res.error ?? "agy returned ERROR status"));
          }
          if (typeof res.response === "string") {
            return { data: parsePossiblyFencedJson<T>(res.response), ...(usage ? { usage } : {}) };
          }
        }
        return { data: parsed as T, ...(usage ? { usage } : {}) };
      }
    }
    throw err;
  }
}

/**
 * Extracts a structured JSON payload from `agy -p ... --output-format json --json-schema ...`.
 * Supports both wrapped `{"result": {"response": "..."}}` and direct JSON responses.
 */
export function extractStructuredJson<T>(rawStdout: string): T {
  return extractStructuredJsonWithUsage<T>(rawStdout).data;
}

function parsePossiblyFencedJson<T>(text: string): T {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned) as T;
}
