import { BUILTIN, type Pack, type Packs } from "./rules.ts";

export interface Options {
  thresholdBytes: number;
  budget: { bytes: number; lines: number };
  packs: string[];
  rules: Partial<Pack>;
}

export const DEFAULT_OPTIONS: Options = {
  thresholdBytes: 2048,
  budget: { bytes: 8192, lines: 200 },
  packs: ["node", "python", "rust", "go", "jvm", "dotnet", "flutter", "terraform", "docker"],
  rules: {},
};

const ANSI =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal escape sequences is the point
  /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][A-Z0-9]|\u001b[=>]/g;

/** Strip ANSI codes, resolve carriage-return progress lines to their last state, trim trailing space, squeeze blank runs. */
export function normalize(text: string): string[] {
  const lines = text
    .replace(ANSI, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => {
      const parts = l.split("\r");
      return (parts.filter((x) => x.length).pop() ?? "").replace(/[ \t]+$/, "");
    });
  const out: string[] = [];
  for (const l of lines) if (!(l === "" && out[out.length - 1] === "")) out.push(l);
  while (out.at(-1) === "") out.pop();
  return out;
}

export type Kind = "error" | "warning" | "pass" | "noise" | "summary" | "frame" | "other";

const GENERIC_ERROR =
  /\b(?:error|errors|fatal|panic|exception|traceback|failed|failure|failing|segmentation fault|cannot find|undefined reference|assertion)\b|✖|✗|✕|\bFAIL\b|\bERR!/i;
const GENERIC_WARNING = /\bwarn(?:ing)?\b/i;
const GENERIC_SUMMARY =
  /^\s*(?:tests?:|test suites?:|test files|ran \d+ tests?|test result:|\d+ (?:passed|failed)|=+ .* =+$|finished\b|build (?:succeeded|successful|failed)|total:|summary)/i;
const GENERIC_PASS = /^\s*(?:✓|✔|ok\b|pass(?:ed)?\b)|\bpassed\b.*\b\d+ms\b|^\s*\.+$/i;
const FRAME =
  /^\s+at\s+\S.*(?:\(.*:\d+(?::\d+)?\)|:\d+(?::\d+)?$)|^\s+File ".*", line \d+|^\s+\d+:\s+0x|^\s+\S+\.go:\d+|^\s+at [\w.$<>]+\(.*\.java:\d+\)|^\s+at .* in .*:line \d+|^\s+\d+: \S+$|^\s*--> .*:\d+:\d+|^goroutine \d+/;
const VENDOR =
  /node_modules|site-packages|dist-packages|\/usr\/lib|\.cargo\/registry|\/go\/pkg\/mod|\/vendor\/|\bjava\.base\/|\bsystem\.private|\/rustc\/|\\node_modules\\|internal\/modules|node:internal/i;

function compile(list: string[] | undefined): RegExp[] {
  return (list ?? []).flatMap((s) => {
    try {
      return [new RegExp(s)];
    } catch {
      return [];
    }
  });
}

export interface Matchers {
  error: RegExp[];
  pass: RegExp[];
  noise: RegExp[];
  summary: RegExp[];
}

export function matchers(options: Options, packs: Packs = BUILTIN): Matchers {
  const m: Matchers = { error: [], pass: [], noise: [], summary: [] };
  for (const name of options.packs) {
    const pack = packs[name];
    if (!pack) continue;
    for (const k of ["error", "pass", "noise", "summary"] as const) m[k].push(...compile(pack[k]));
  }
  for (const k of ["error", "pass", "noise", "summary"] as const) m[k].push(...compile(options.rules[k]));
  return m;
}

export function classify(line: string, m: Matchers): Kind {
  if (FRAME.test(line)) return "frame";
  if (m.error.some((r) => r.test(line)) || GENERIC_ERROR.test(line)) return "error";
  if (m.summary.some((r) => r.test(line)) || GENERIC_SUMMARY.test(line)) return "summary";
  if (m.noise.some((r) => r.test(line))) return "noise";
  if (m.pass.some((r) => r.test(line)) || GENERIC_PASS.test(line)) return "pass";
  if (GENERIC_WARNING.test(line)) return "warning";
  return "other";
}

/** A key that ignores numbers, hashes and paths, so "Compiling serde v1.0.1" and "Compiling rand v0.8.5" match. */
export function template(line: string): string {
  return line
    .replace(/\b[0-9a-f]{7,40}\b/gi, "#")
    .replace(/(?:[A-Za-z]:)?[\\/][\w.@+~-]+(?:[\\/][\w.@+~-]+)+/g, "<path>")
    .replace(/\d+(?:\.\d+)*/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

export interface Result {
  text: string;
  linesIn: number;
  linesOut: number;
  bytesIn: number;
  bytesOut: number;
  compressed: boolean;
}

interface Plan {
  head: number;
  tail: number;
  context: number;
}

function build(lines: string[], kinds: Kind[], plan: Plan): string[] {
  const keep = new Set<number>();
  const n = lines.length;
  for (let i = 0; i < Math.min(plan.head, n); i++) keep.add(i);
  for (let i = Math.max(0, n - plan.tail); i < n; i++) keep.add(i);
  for (let i = 0; i < n; i++) {
    if (kinds[i] === "summary") keep.add(i);
    if (kinds[i] === "error")
      for (let j = Math.max(0, i - plan.context); j <= Math.min(n - 1, i + plan.context); j++) keep.add(j);
  }
  const out: string[] = [];
  let i = 0;
  while (i < n) {
    if (keep.has(i)) {
      // inside a kept region: fold library frames
      if (kinds[i] === "frame") {
        let j = i;
        while (j < n && keep.has(j) && kinds[j] === "frame" && VENDOR.test(lines[j] as string)) j++;
        if (j - i >= 2) {
          out.push(`    … ${j - i} library frames`);
          i = j;
          continue;
        }
      }
      out.push(lines[i] as string);
      i++;
      continue;
    }
    let j = i;
    while (j < n && !keep.has(j)) j++;
    out.push(...foldRegion(lines.slice(i, j), kinds.slice(i, j)));
    i = j;
  }
  return out;
}

/** An elided region: count passing lines, fold runs of the same template, drop noise, and say what was left out. */
function foldRegion(lines: string[], kinds: Kind[]): string[] {
  const out: string[] = [];
  const pass = kinds.filter((k) => k === "pass").length;
  const noise = kinds.filter((k) => k === "noise").length;
  const rest = lines
    .map((l, i) => ({ l, k: kinds[i] as Kind }))
    .filter((x) => x.k !== "pass" && x.k !== "noise");
  let i = 0;
  while (i < rest.length) {
    const key = template((rest[i] as { l: string }).l);
    let j = i + 1;
    while (j < rest.length && template((rest[j] as { l: string }).l) === key) j++;
    if (j - i >= 3)
      out.push(`… ${j - i} similar lines (e.g. "${(rest[i] as { l: string }).l.trim().slice(0, 70)}")`);
    else for (let q = i; q < j; q++) out.push((rest[q] as { l: string }).l);
    i = j;
  }
  const extra: string[] = [];
  if (pass) extra.push(`${pass} passing line${pass === 1 ? "" : "s"}`);
  if (noise) extra.push(`${noise} progress or noise line${noise === 1 ? "" : "s"}`);
  if (lines.length > 3 || extra.length)
    out.push(`[… ${lines.length} lines elided${extra.length ? `: ${extra.join(", ")}` : ""} …]`);
  return out;
}

const bytes = (s: string): number => Buffer.byteLength(s);

/** Compress command output. Every line that looks like an error is kept; the result is never longer than the input. */
export function compress(raw: string, options: Options = DEFAULT_OPTIONS, packs: Packs = BUILTIN): Result {
  const bytesIn = bytes(raw);
  const plain = (): Result => ({
    text: raw,
    linesIn: raw.split("\n").length,
    linesOut: raw.split("\n").length,
    bytesIn,
    bytesOut: bytesIn,
    compressed: false,
  });
  if (bytesIn < options.thresholdBytes) return plain();
  const lines = normalize(raw);
  const m = matchers(options, packs);
  const kinds = lines.map((l) => classify(l, m));
  const plans: Plan[] = [
    { head: 20, tail: 40, context: 3 },
    { head: 10, tail: 20, context: 1 },
    { head: 5, tail: 10, context: 0 },
  ];
  let out: string[] = [];
  for (const plan of plans) {
    out = build(lines, kinds, plan);
    if (bytes(out.join("\n")) <= options.budget.bytes && out.length <= options.budget.lines) break;
  }
  const text = out.join("\n");
  if (bytes(text) >= bytesIn) return plain();
  return {
    text,
    linesIn: lines.length,
    linesOut: out.length,
    bytesIn,
    bytesOut: bytes(text),
    compressed: true,
  };
}
