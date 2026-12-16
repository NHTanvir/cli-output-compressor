import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compress, DEFAULT_OPTIONS, type Options } from "./pipeline.ts";
import { record, saveLog } from "./store.ts";

export type Agent = "claude" | "codex" | "gemini";

export const SKIP = [
  /^\s*(?:cat|head|tail|less|more|bat|jq|nl)\b/,
  /^\s*sed\s+-n\b/,
  /^\s*git\s+(?:show|cat-file|blame)\b/,
  /^\s*(?:echo|printf)\b/,
  /\bcli-output-compressor run\b/,
];

export function loadOptions(root: string): Options & { skip: string[] } {
  const file = join(root, ".cli-output-compressor.json");
  const base = { ...DEFAULT_OPTIONS, skip: [] as string[] };
  if (!existsSync(file)) return base;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Options> & { skip?: string[] };
  return {
    thresholdBytes: raw.thresholdBytes ?? base.thresholdBytes,
    budget: { ...base.budget, ...raw.budget },
    packs: raw.packs ?? base.packs,
    rules: raw.rules ?? {},
    skip: raw.skip ?? [],
  };
}

export const skipped = (command: string, extra: string[]): boolean =>
  SKIP.some((r) => r.test(command)) || extra.some((s) => new RegExp(s).test(command));

export function footer(
  r: { linesIn: number; linesOut: number; bytesIn: number; bytesOut: number },
  log: string,
): string {
  const pct = Math.round((1 - r.bytesOut / r.bytesIn) * 100);
  return `[cli-output-compressor: ${r.linesIn.toLocaleString("en-US")} → ${r.linesOut.toLocaleString("en-US")} lines (${pct}%); full log: ${log}]`;
}

/** Compress one text and attach the footer; returns null when it should be left alone. */
export function squeeze(
  text: string,
  command: string,
  root: string,
  options: Options & { skip: string[] },
): string | null {
  if (skipped(command, options.skip)) return null;
  try {
    const r = compress(text, options);
    if (!r.compressed) return null;
    const log = saveLog(root, text);
    record(command, r.bytesIn, r.bytesOut);
    return `${r.text}\n${footer(r, log.replace(`${root}/`, ""))}`;
  } catch {
    return null;
  }
}

interface Input {
  cwd?: string;
  tool_name?: string;
  tool_input?: { command?: string } & Record<string, unknown>;
  tool_response?: unknown;
}

const WRAP = "cli-output-compressor run";

/** PostToolUse (Claude), AfterTool (Gemini), PreToolUse wrapper (Codex). Anything unexpected leaves the output alone. */
export function hook(agent: Agent, event: "post" | "pre", raw: string, fallbackCwd: string): string | null {
  const input = JSON.parse(raw || "{}") as Input;
  const root = input.cwd ?? fallbackCwd;
  const command = input.tool_input?.command ?? "";
  const isShell =
    input.tool_name === "Bash" ||
    input.tool_name === "run_shell_command" ||
    (agent === "codex" && /shell|exec/i.test(input.tool_name ?? ""));
  if (!isShell || !command) return null;
  const options = loadOptions(root);
  if (agent === "codex") {
    if (event !== "pre" || skipped(command, options.skip)) return null;
    const b64 = Buffer.from(command, "utf8").toString("base64");
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: { ...input.tool_input, command: `${WRAP} --root ${JSON.stringify(root)} --b64 ${b64}` },
      },
    });
  }
  if (event !== "post") return null;
  const resp = input.tool_response;
  if (agent === "claude" && typeof resp === "object" && resp !== null) {
    const r = resp as { stdout?: string; stderr?: string };
    const out = squeeze(r.stdout ?? "", command, root, options);
    const err = squeeze(r.stderr ?? "", command, root, options);
    if (out === null && err === null) return null;
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        updatedToolOutput: { ...r, stdout: out ?? r.stdout ?? "", stderr: err ?? r.stderr ?? "" },
      },
    });
  }
  if (agent === "gemini") {
    const text = typeof resp === "string" ? resp : (resp as { llmContent?: string } | undefined)?.llmContent;
    const squeezed = typeof text === "string" ? squeeze(text, command, root, options) : null;
    return squeezed === null ? null : JSON.stringify({ decision: "deny", reason: squeezed });
  }
  return null;
}
