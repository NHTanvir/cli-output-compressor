import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Agent } from "./agents.ts";

type Json = Record<string, unknown>;
type Group = { hooks?: { command?: string }[] };

export const settingsFile = (a: Agent): string =>
  a === "claude" ? ".claude/settings.json" : a === "gemini" ? ".gemini/settings.json" : ".codex/hooks.json";

export function merge(existing: string | null, agent: Agent, prefix: string): string {
  let data: Json = {};
  if (existing?.trim()) {
    try {
      data = JSON.parse(existing) as Json;
    } catch (error) {
      throw new Error(`settings file is not plain JSON (${(error as Error).message}); add the hook by hand`);
    }
  }
  const hooks = (
    typeof data.hooks === "object" && data.hooks !== null && !Array.isArray(data.hooks) ? data.hooks : {}
  ) as Record<string, Group[]>;
  const [event, matcher, ev] =
    agent === "claude"
      ? ["PostToolUse", "Bash", "post"]
      : agent === "gemini"
        ? ["AfterTool", "run_shell_command", "post"]
        : ["PreToolUse", "Bash", "pre"];
  const entry = {
    matcher,
    hooks: [
      {
        type: "command",
        command: `${prefix} hook --agent ${agent} --event ${ev}`,
        ...(agent === "gemini" ? { name: "output-compressor", timeout: 5000 } : { timeout: 15 }),
      },
    ],
  };
  hooks[event as string] = [
    ...(hooks[event as string] ?? []).filter(
      (g) => !(g.hooks ?? []).some((h) => /cli-output-compressor hook --agent/.test(h.command ?? "")),
    ),
    entry,
  ];
  data.hooks = hooks;
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function plan(
  root: string,
  agent: Agent,
  prefix: string,
): { file: string; before: string | null; after: string } {
  const file = join(root, settingsFile(agent));
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  return { file, before, after: merge(before, agent, prefix) };
}

export function apply(p: { file: string; before: string | null; after: string }): string[] {
  mkdirSync(dirname(p.file), { recursive: true });
  const done: string[] = [];
  if (p.before !== null) {
    copyFileSync(p.file, `${p.file}.bak`);
    done.push(`backup ${p.file}.bak`);
  }
  writeFileSync(p.file, p.after);
  done.push(`wrote ${p.file}`);
  return done;
}
