import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Agent, hook, loadOptions } from "./agents.ts";
import { diff } from "./diff.ts";
import { apply, plan } from "./init.ts";
import { compress } from "./pipeline.ts";
import { runWrapped } from "./run.ts";
import { stats } from "./store.ts";
import { unwrapB64 } from "./util.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  readStdin(): string;
}

export const COMMANDS: [string, string][] = [
  ["hook --agent <claude|codex|gemini> --event <post|pre>", "Hook entry point; reads JSON on stdin"],
  ["run --b64 <command> [--root DIR]", "Run a command verbatim and print compressed output (Codex wrapper)"],
  ["compress [file|-]", "Compress a file or stdin and print the result"],
  ["stats [--json]", "Bytes in and out per command name"],
  ["init --agent <claude|codex|gemini> [--yes]", "Install the hook (diff first)"],
];

const OPTIONS = {
  agent: { type: "string" },
  event: { type: "string" },
  b64: { type: "string" },
  root: { type: "string" },
  json: { type: "boolean" },
  yes: { type: "boolean" },
  command: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

class UsageError extends Error {}

export const help = (): string =>
  [
    "Usage: cli-output-compressor <command>",
    "",
    ...COMMANDS.map(([u, d]) => `  ${u.padEnd(58)} ${d}`),
    "",
    "`run` returns the wrapped command's own exit code. A compressor error prints the raw output.",
  ].join("\n");

export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (error) {
    io.err(`error: ${(error as Error).message}`);
    return 2;
  }
}

async function run(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: OPTIONS,
    allowPositionals: true,
    strict: true,
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    io.out(help());
    return command || values.help ? 0 : 2;
  }
  switch (command) {
    case "hook": {
      const agent = values.agent as Agent;
      if (!["claude", "codex", "gemini"].includes(agent) || !["post", "pre"].includes(values.event ?? ""))
        throw new UsageError(
          "usage: cli-output-compressor hook --agent <claude|codex|gemini> --event <post|pre>",
        );
      try {
        const out = hook(agent, values.event as "post" | "pre", io.readStdin(), io.cwd);
        if (out) io.out(out);
      } catch (error) {
        io.err(`cli-output-compressor hook: ${(error as Error).message}`);
      }
      return 0;
    }
    case "run": {
      if (!values.b64) throw new UsageError("run needs --b64");
      return runWrapped(unwrapB64(values.b64), values.root ?? io.cwd);
    }
    case "compress": {
      const src = rest[0] ?? "-";
      const text = src === "-" ? io.readStdin() : readFileSync(src, "utf8");
      const r = compress(text, loadOptions(io.cwd));
      io.out(r.text.replace(/\n$/, ""));
      io.err(
        `${r.linesIn} → ${r.linesOut} lines, ${r.bytesIn} → ${r.bytesOut} bytes${r.compressed ? "" : " (left as is)"}`,
      );
      return 0;
    }
    case "stats": {
      const rows = stats();
      if (values.json) io.out(JSON.stringify(rows, null, 2));
      else if (rows.length === 0) io.out("no runs recorded yet");
      else
        for (const r of rows)
          io.out(
            `${r.cmd.padEnd(16)} ${String(r.runs).padStart(4)} runs  ${r.in.toLocaleString("en-US")} → ${r.out.toLocaleString("en-US")} bytes  ${r.saved}% saved`,
          );
      return 0;
    }
    case "init": {
      const agent = values.agent as Agent | undefined;
      if (!agent || !["claude", "codex", "gemini"].includes(agent))
        throw new UsageError("init needs --agent claude|codex|gemini");
      const p = plan(io.cwd, agent, values.command ?? "cli-output-compressor");
      if (p.before === p.after) {
        io.out(`${p.file}: hook already installed`);
        return 0;
      }
      io.out(diff(p.before, p.after, p.file));
      if (!values.yes) {
        io.out("\nNothing written. Run again with --yes to apply (an existing file is backed up to .bak).");
        return 0;
      }
      for (const l of apply(p)) io.out(l);
      return 0;
    }
    default:
      throw new UsageError(`unknown command "${command}". Run cli-output-compressor --help`);
  }
}
