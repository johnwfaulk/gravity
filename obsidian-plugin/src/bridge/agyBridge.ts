import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { AgyStreamEvent, GravitySettings, RunUsageMetrics } from "../types";
import { AgyStreamParser, extractStructuredJsonWithUsage } from "./streamParser";

export interface ChatTurnOptions {
  cwd: string;
  conversationId?: string;
  signal?: AbortSignal;
  onEvent: (event: AgyStreamEvent) => void;
}

export interface ChatTurnResult {
  conversationId: string;
  response: string;
  usage?: RunUsageMetrics;
}

export interface StructuredJobOptions {
  cwd: string;
  jsonSchema: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function buildAugmentedEnv(): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraPaths = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ];
  const currentPath = process.env.PATH ?? "";
  const merged = [...new Set([...extraPaths, ...currentPath.split(path.delimiter).filter(Boolean)])];
  return {
    ...process.env,
    PATH: merged.join(path.delimiter),
  };
}

export class AgyBridge {
  private getSettings: () => GravitySettings;

  constructor(getSettings: () => GravitySettings) {
    this.getSettings = getSettings;
  }

  private resolveBinary(): string {
    return this.getSettings().agyPath || "agy";
  }

  async testConnection(): Promise<string> {
    const bin = this.resolveBinary();
    return new Promise((resolve, reject) => {
      const child = spawn(bin, ["--version"], {
        env: buildAugmentedEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d.toString()));
      child.stderr.on("data", (d) => (stderr += d.toString()));
      child.on("error", (err) => reject(err));
      child.on("close", (code) => {
        if (code === 0) {
          resolve(stdout.trim() || "ok");
        } else {
          reject(new Error(stderr.trim() || `Exited with code ${code}`));
        }
      });
    });
  }

  async sendChatTurn(prompt: string, options: ChatTurnOptions): Promise<ChatTurnResult> {
    const settings = this.getSettings();
    const bin = this.resolveBinary();
    const args: string[] = ["-p", prompt, "--output-format", "stream-json"];

    if (options.conversationId) {
      args.push("--conversation", options.conversationId);
    }
    if (settings.model) {
      args.push("--model", settings.model);
    }
    if (settings.effort) {
      args.push("--effort", settings.effort);
    }

    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        cwd: options.cwd,
        env: buildAugmentedEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });

      const parser = new AgyStreamParser();
      let conversationId = options.conversationId ?? "";
      let accumulatedText = "";
      let finalResponse = "";
      let stderrText = "";
      let resultError: string | undefined;
      let resultUsage: RunUsageMetrics | undefined;

      const onAbort = () => {
        child.kill("SIGTERM");
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      const dispatchEvents = (events: AgyStreamEvent[]) => {
        for (const ev of events) {
          if (ev.type === "init" && ev.conversationId) {
            conversationId = ev.conversationId;
          } else if (ev.type === "delta") {
            accumulatedText += ev.text;
          } else if (ev.type === "result") {
            if (ev.conversationId) conversationId = ev.conversationId;
            if (ev.response) finalResponse = ev.response;
            if (ev.usage) resultUsage = ev.usage;
            if (ev.status === "ERROR") resultError = ev.error ?? "Unknown agy error";
          }
          options.onEvent(ev);
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        dispatchEvents(parser.push(chunk.toString("utf8")));
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderrText += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        options.signal?.removeEventListener("abort", onAbort);
        reject(err);
      });

      child.on("close", (code) => {
        options.signal?.removeEventListener("abort", onAbort);
        dispatchEvents(parser.flush());

        if (options.signal?.aborted) {
          reject(new Error("Request cancelled"));
          return;
        }
        if (resultError) {
          reject(new Error(resultError));
          return;
        }
        if (code !== 0 && !finalResponse && !accumulatedText) {
          reject(new Error(stderrText.trim() || `agy exited with status ${code}`));
          return;
        }

        resolve({
          conversationId,
          response: finalResponse || accumulatedText,
          ...(resultUsage ? { usage: resultUsage } : {}),
        });
      });
    });
  }

  async runStructuredJob<T>(prompt: string, options: StructuredJobOptions): Promise<T> {
    const { data } = await this.runStructuredJobWithUsage<T>(prompt, options);
    return data;
  }

  async runStructuredJobWithUsage<T>(
    prompt: string,
    options: StructuredJobOptions
  ): Promise<{ data: T; usage?: RunUsageMetrics }> {
    const settings = this.getSettings();
    const bin = this.resolveBinary();
    const args: string[] = [
      "-p",
      prompt,
      "--output-format",
      "json",
      "--json-schema",
      options.jsonSchema,
    ];

    if (settings.model) {
      args.push("--model", settings.model);
    }
    if (settings.effort) {
      args.push("--effort", settings.effort);
    }
    if (options.timeoutMs && options.timeoutMs > 0) {
      args.push("--print-timeout", `${Math.ceil(options.timeoutMs / 1000)}s`);
    }

    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        cwd: options.cwd,
        env: buildAugmentedEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      const onAbort = () => child.kill("SIGTERM");
      options.signal?.addEventListener("abort", onAbort, { once: true });

      child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
      child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));

      child.on("error", (err) => {
        options.signal?.removeEventListener("abort", onAbort);
        reject(err);
      });

      child.on("close", (code) => {
        options.signal?.removeEventListener("abort", onAbort);
        if (options.signal?.aborted) {
          reject(new Error("Structured job cancelled"));
          return;
        }
        try {
          const parsed = extractStructuredJsonWithUsage<T>(stdout);
          resolve(parsed);
        } catch (err) {
          reject(
            new Error(
              `Failed to parse structured agy output (exit ${code}): ${
                err instanceof Error ? err.message : String(err)
              }${stderr.trim() ? `\n${stderr.trim()}` : ""}`
            )
          );
        }
      });
    });
  }
}
