import { spawn } from "node:child_process";
import { loadOptions, squeeze } from "./agents.ts";

/** Run the original command verbatim (stdout and stderr in one stream, in order), print compressed output, return its exit code. */
export function runWrapped(command: string, root: string): Promise<number> {
  const options = loadOptions(root);
  return new Promise((resolve) => {
    const merged = process.platform === "win32" ? `(${command}) 2>&1` : `{ ${command}\n} 2>&1`;
    const child = spawn(
      process.platform === "win32" ? "cmd" : "sh",
      process.platform === "win32" ? ["/d", "/s", "/c", merged] : ["-c", merged],
      { cwd: process.cwd(), stdio: ["inherit", "pipe", "inherit"] },
    );
    const chunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.on("error", () => resolve(127));
    child.on("close", (code, signal) => {
      const text = Buffer.concat(chunks).toString("utf8");
      let shown = text;
      try {
        shown = squeeze(text, command, root, options) ?? text;
      } catch {
        shown = text;
      }
      process.stdout.write(shown.endsWith("\n") ? shown : `${shown}\n`);
      resolve(code ?? (signal ? 128 : 1));
    });
  });
}
