export interface Pack {
  noise: string[];
  pass: string[];
  error: string[];
  summary: string[];
}

export type Packs = Record<string, Pack>;

const p = (noise: string[], pass: string[], error: string[], summary: string[]): Pack => ({
  noise,
  pass,
  error,
  summary,
});

export const BUILTIN: Packs = {
  node: p(
    ["^npm (?:warn|notice)\\b", "^\\s*added \\d+ packages", "^> "],
    ["^\\s*(?:✓|✔|PASS)\\b"],
    ["^\\s*(?:✕|✖|FAIL)\\b", "ERR!", "\\bTypeError\\b|\\bReferenceError\\b|\\bSyntaxError\\b"],
    ["^Tests?:", "^Test Suites:", "^Test Files", "^Time:"],
  ),
  python: p(
    ["^Collecting ", "^\\s*Downloading ", "^\\s*Using cached "],
    ["^\\S+\\.py [.sxFE]+", "PASSED"],
    ["^E\\s", "^FAILED ", "Traceback \\(most recent call last\\)", "\\bAssertionError\\b"],
    ["^=+ .*(?:passed|failed|error).* =+$", "^Ran \\d+ tests?"],
  ),
  rust: p(
    ["^\\s*(?:Compiling|Downloaded|Downloading|Blocking|Fresh|Checking) "],
    ["^test .* \\.\\.\\. ok$"],
    ["^error(?:\\[E\\d+\\])?:", "^---- .* stdout ----", "panicked at", "^test .* \\.\\.\\. FAILED$"],
    ["^test result:", "^\\s*Finished "],
  ),
  go: p(
    ["^go: downloading "],
    ["^--- PASS", "^ok\\s"],
    ["^--- FAIL", "^FAIL\\b", "^panic:", "\\.go:\\d+:\\d+: "],
    ["^PASS$", "^ok\\s", "^FAIL\\s"],
  ),
  jvm: p(
    ["^\\[INFO\\] Download(?:ing|ed)", "^Download(?:ing|ed) "],
    ["Tests run:.*Failures: 0, Errors: 0"],
    ["^\\[ERROR\\]", "FAILURE!", "^Exception in thread", "BUILD FAILED"],
    ["^\\[INFO\\] BUILD", "Tests run:", "^BUILD (?:SUCCESSFUL|FAILED)"],
  ),
  dotnet: p(
    ["^\\s*Restored ", "^\\s*Determining projects"],
    ["^\\s*Passed "],
    ["error [A-Z]+\\d+:", "^\\s*Failed ", "Build FAILED"],
    ["^Passed!|^Failed!", "^Build succeeded", "Total tests:"],
  ),
  flutter: p(
    ["^Running Gradle task", "^Resolving dependencies", "^\\s*\\d+ packages? "],
    ["^\\d\\d:\\d\\d \\+\\d+: .*$"],
    ["^\\d\\d:\\d\\d .*-\\d+:", "EXCEPTION CAUGHT", "Some tests failed"],
    ["^\\d\\d:\\d\\d \\+\\d+.*All tests passed"],
  ),
  terraform: p(
    ["^\\S+: (?:Refreshing state|Reading|Read complete)", "^\\s*Initializing "],
    ["^\\S+: (?:Creation|Modifications|Destruction) complete"],
    ["^Error:", "│ Error:", "^╷"],
    ["^Plan:", "^Apply complete!", "^No changes\\."],
  ),
  docker: p(
    [
      "^#\\d+ (?:\\[.*\\] )?(?:CACHED|DONE|sha256:)",
      "^\\s*[0-9a-f]{12}: (?:Pulling|Waiting|Verifying|Download|Pull complete)",
    ],
    [],
    ["^ERROR\\b", "failed to solve", "returned a non-zero code"],
    ["^Successfully built", "^Successfully tagged"],
  ),
};
