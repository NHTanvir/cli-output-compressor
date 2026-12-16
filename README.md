# cli-output-compressor: reduce LLM token use from command output in Claude Code, Codex and Gemini CLI

```
cli-output-compressor init --agent claude   # PostToolUse hook (diff first, --yes to write)
cli-output-compressor stats                 # bytes in and out per command name
cmd 2>&1 | cli-output-compressor compress   # try it on any output
```

**The command is never rewritten** (Claude Code, Gemini CLI). The agent's command runs exactly as written; a `PostToolUse` hook replaces what the model sees with `updatedToolOutput` (`{stdout, stderr, interrupted, isImage}`), and Gemini's `AfterTool` returns the compressed text as the result. Codex's `PostToolUse` cannot replace output, so there a `PreToolUse` hook swaps the command for `cli-output-compressor run --b64 <cmd>`, which runs the original verbatim (stdout and stderr in one ordered stream), passes the exit code through and prints the compressed output.

What it does to output of 2 KB or more:

- strips ANSI codes and resolves `\r` progress lines; squeezes blank runs;
- keeps **every line that looks like an error**, with 3 lines of context, plus summaries (`Tests:`, `test result:`, `BUILD ...`), the first 20 and last 40 lines;
- counts passing-test lines, drops download and progress noise, folds repeated lines by template (`… 38 similar lines (e.g. "Compiling serde v1.0.#")`), folds library stack frames;
- ends with `[cli-output-compressor: 4,210 → 380 lines (91%); full log: .agent-output/<id>.log]`; the full output is always kept there (50 files, 7 days, git-ignored).

Never compressed: outputs under 2 KB, `cat`, `head`, `tail`, `sed -n`, `jq`, `git show`, `echo`. Built-in packs: node, python, rust, go, jvm, dotnet, flutter, terraform, docker. Extend per project in `.cli-output-compressor.json`:
`{"thresholdBytes": 2048, "budget": {"bytes": 8192, "lines": 200}, "skip": ["^make deploy"], "packs": ["node"], "rules": {"noise": ["^Downloading "], "error": ["^FATAL"]}}`.

`stats` is computed from a local file that stores only the command name (first word) and byte counts. No telemetry.

## Limits

- Error detection is pattern-based: a failure that prints no error-like words is not specially protected, but the full log is always one path away.
- Gemini's `AfterTool` replacement via `decision: "deny"` + `reason` follows the plan and was not verified against current Gemini docs.
- The compression ratio on real outputs has not been measured here; the rule packs were written from memory of each tool's output.

MIT licensed.
