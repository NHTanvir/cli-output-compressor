import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DIR = ".agent-output";

/** Keep the full output so nothing is lost; 50 files and 7 days of history. Returns the log path. */
export function saveLog(root: string, text: string, id = Math.random().toString(16).slice(2, 6)): string {
  const dir = join(root, DIR);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, ".gitignore"))) writeFileSync(join(dir, ".gitignore"), "*\n");
  const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${id}.log`);
  writeFileSync(file, text);
  const logs = readdirSync(dir)
    .filter((n) => n.endsWith(".log"))
    .sort();
  const cutoff = Date.now() - 7 * 86_400_000;
  logs.forEach((name, i) => {
    const old = i < logs.length - 50;
    if (old || statSync(join(dir, name)).mtimeMs < cutoff) rmSync(join(dir, name), { force: true });
  });
  return file;
}

export const statsFile = (): string =>
  join(
    process.env.CLI_OUTPUT_COMPRESSOR_HOME ??
      join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "cli-output-compressor"),
    "stats.jsonl",
  );

/** Only the command name (first word, no arguments) and byte counts are stored. */
export function record(command: string, bytesIn: number, bytesOut: number): void {
  const file = statsFile();
  mkdirSync(join(file, ".."), { recursive: true });
  const name = (command.trim().split(/\s+/)[0] ?? "").split(/[\\/]/).pop() ?? "";
  appendFileSync(
    file,
    `${JSON.stringify({ cmd: name, in: bytesIn, out: bytesOut, at: new Date().toISOString() })}\n`,
  );
}

export interface StatRow {
  cmd: string;
  runs: number;
  in: number;
  out: number;
  saved: number;
}

export function stats(): StatRow[] {
  if (!existsSync(statsFile())) return [];
  const by = new Map<string, StatRow>();
  for (const line of readFileSync(statsFile(), "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as { cmd: string; in: number; out: number };
      const r = by.get(e.cmd) ?? { cmd: e.cmd, runs: 0, in: 0, out: 0, saved: 0 };
      r.runs += 1;
      r.in += e.in;
      r.out += e.out;
      by.set(e.cmd, r);
    } catch {
      // skip a torn line
    }
  }
  return [...by.values()]
    .map((r) => ({ ...r, saved: r.in ? Math.round((1 - r.out / r.in) * 100) : 0 }))
    .sort((a, b) => b.in - a.in);
}
