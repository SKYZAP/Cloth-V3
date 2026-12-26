# Code intelligence

What helps the agent write correct code:
- **language servers** (the `lsp` tool, and a type check after every edit);
- **ast-grep** (structural search and rewrite, plus rule checks: built-in and the user's);
- **formatters and linters**;
- the built-in **coding rules** instructions.

Configured in Settings › Code (Languages, Formatters and linters, Coding rules: the rules folder) and per chat
with the Code intelligence switch in the Setup tab.

## Code map

| File | Role |
|---|---|
| `src/main/agent/lsp.ts` | `LspManager`: a server per workspace + language, started lazily, stopped after 10 idle minutes; position helpers, diagnostics formatting, applying workspace edits |
| `src/main/agent/lsp-install.ts` | Installing gopls, rust-analyzer, clangd and jdtls into `<data>/lsp` |
| `src/main/agent/ast.ts` | ast-grep (`@ast-grep/napi`, with Go, Java, Python and Rust grammars): `ast_grep`, `ast_edit` |
| `src/main/agent/rules.ts` | `CODING_RULES`, folder notes, ast-grep rule files, violation reports |
| `src/main/agent/builtin-rules.ts` | `BUILTIN_RULES` (29 rule checks) and `seedBuiltinRules` |
| `src/main/agent/formatters.ts` | The formatter and linter table (`TOOLS`), `plan`, `checkChanged`, `checkProblems` (report only, for the Done gate), `agentInstruction` |
| `src/main/agent/formatter-install.ts` | Downloads ruff, biome, golangci-lint and google-java-format into `<data>/formatters` |
| `src/shared/formatters.ts` | `CodeChecks` settings, tool ids |
| `src/main/agent/workspace.ts` | The `lsp` tool and the post-edit checks in the change pipeline |

## Language servers

### Which servers

| Language | Server | Where it comes from |
|---|---|---|
| TypeScript / JavaScript | TypeScript 7's native `tsc --lsp --stdio` | Bundled (the `typescript` dependency; in `resources` when packaged) |
| Python | Pyright | Bundled (the `pyright` dependency) |
| Go | gopls | PATH, or installed (`go install golang.org/x/tools/gopls@latest`; needs Go) |
| Rust | rust-analyzer | PATH, or installed from GitHub releases |
| C / C++ | clangd | PATH, or installed from GitHub releases |
| Java | jdtls | Installed from the Eclipse snapshot; needs Java 21+ (`findJava`, `javaMajor`) |

`lspLanguage(file)` maps a file extension to a server and language id. `PATH_SERVERS` lists the PATH programs and
their download URLs.

### Lifecycle

`LspManager.server(root, file)`:
- starts the server for that workspace + language on first use, speaking JSON-RPC over stdio
  (`vscode-jsonrpc`, `vscode-languageserver-protocol`);
- opens files on demand and collects `publishDiagnostics`;
- stops servers idle for 10 minutes (`IDLE_MS`); `disposeAll()` at quit.

**jdtls** answers slowly on a cold JVM (up to 120 s to start) and then imports Maven or Gradle projects (up to
5 minutes). Until `ready`, post-edit checks skip Java with a note. Each workspace gets its own jdtls data folder
(`jdtlsDataDir`).

Settings › Code › Languages (`settings.languages`) lists which servers are on. The Languages page installs, uninstalls
and shows sizes and status. Status changes go out on the `languageServers` event.

### The `lsp` tool

Offered with a workspace and code intelligence on. Operations:
- `definition` and `references` (`locations` → `describeLocations`, at most 50, with line text);
- `hover` (`hoverText`);
- `symbols` / outline (`outline`);
- `diagnostics` (`formatDiagnostics`);
- `rename`, which applies a `WorkspaceEdit` through the change pipeline, so it's approved and checkpointed like
  any edit.

Positions can be given as line + symbol name; `findPosition` finds the column.

### Type check after edits

After `write`, `edit` or `ast_edit`, up to 5 changed files with a server get error-level diagnostics (12 s
timeout). The result is added to the tool result: "Type errors after this change — …" or "✓ file: no type
errors". The system prompt tells the agent not to run `lsp diagnostics` on a file it just changed.

## ast-grep

- **`ast_grep`:** a pattern search that is code with metavariables (`fetch($URL, $$$REST)`), with language and
  path filters. It returns matches with file, line and text.
- **`ast_edit`:** pattern + rewrite across files (renames, API migrations). Every changed file goes through one
  approval and is checkpointed.
- `supportedLanguages()`: the napi built-ins (JS, TS, TSX, HTML, CSS) plus the registered Go, Java, Python and
  Rust grammars.

### Rule checks (`rules.ts`)

1. Rules come from the folder's `sgconfig.yml` or `.rules/ast-grep/sgconfig.yml` (its `ruleDirs`), plus the
   **global rules folder** `~/.cloth/rules` (`globalRulesDir(configDir)`). At most 200 rule files are loaded.
2. After each change, up to 20 changed files are checked, and up to 8 violations are reported per file
   (`formatViolations`). They're added to the tool result so the model fixes them in the same turn.
3. **Only violations the change introduced are reported** (`newViolations`). Each match is keyed by rule and
   matched code, and matches already in the file before the change are subtracted, so a violation that only
   moved isn't reported again. An edit to old code isn't buried under what was already there.
4. A rule that fails to compile for its language is skipped and logged (`matchRules` catches it). That's why the
   built-in rules' tests compile every copy in its language.
5. A match on or right under a line with `ast-grep-ignore` (all rules) or `ast-grep-ignore: <rule>, …` is skipped.
   `@ast-grep/napi` doesn't do this itself, so `matchRules` filters them.
6. Build mode runs the same rules over a whole change in its Done gate (`changeProblems`); see
   [spec-to-ship](../spec-to-ship/README.md).

The system prompt says so when rules exist.

### Built-in rules (`builtin-rules.ts`)

`seedBuiltinRules` writes each of `BUILTIN_RULES` to the global rules folder as `<id>.yml` once (`kv
builtin.rulesSeeded`), like the built-in skills: a rule file the user edits or deletes stays that way.
`CLOTH_BUILTIN_RULES=off` leaves them out (the test suite sets it). Each file holds one ast-grep document per
language, and a rule can differ per language where the grammars' node kinds differ (`rule(language)`).

26 are ports of oh-my-pi's bundled rules (MIT). OMP matches those with regular expressions on the model's
output stream; as ast-grep rules, strings and comments don't trigger them.

| Language | Rules |
|---|---|
| Go | `go-add-cleanup`, `go-bench-loop` (`*_test.go`), `go-exp-promoted`, `go-ioutil`, `go-join-hostport`, `go-new-expr`, `go-rand-v2`, `go-range-int` |
| Rust | `rs-box-leak`, `rs-future-prelude`, `rs-lazylock`, `rs-match-ergonomics`, `rs-result-type` |
| TypeScript (some JS too) | `ts-bare-catch`, `ts-import-type`, `ts-no-any`, `ts-no-deprecated-leftovers`, `ts-no-dynamic-import`, `ts-no-inline-cast-access`, `ts-no-local-is-record`, `ts-no-return-type` (not for timer handles), `ts-no-test-timers` (tests only), `ts-no-tiny-functions`, `ts-promise-with-resolvers`, `ts-redundant-clear-guard`, `ts-set-map` |
| Cloth's own (JS, TS) | `no-magic-numbers` (not in tests; named values, config properties, defaults, fields, enums, indexes and 0, 1, 2, 10, 100, 1000 are fine), `no-else-after-return`, `deep-nesting` (three nested `if`s in one function, else-if chains excluded) |

Severities: `warning` for likely bugs or deprecated APIs, `hint` for style. On Cloth's own `src/` (71,500 lines)
the most frequent are `no-magic-numbers` (about 2,700), `ts-no-tiny-functions` (about 390) and `ts-import-type`
(about 130), which is why only new violations are reported.

## Formatters and linters (`formatters.ts`)

### The tools

| Tool | Languages | Detected by |
|---|---|---|
| Biome | JS, TS, JSON, CSS | `biome.json(c)`. When present it replaces Prettier and ESLint |
| Prettier | JS, TS, CSS, HTML, MD, YAML… | `.prettierrc*`, `prettier.config.*`, `package.json` key. Bundled copy |
| ESLint | JS, TS | `eslint.config.*`, `.eslintrc*`, `package.json` `eslintConfig` |
| Black | Python | `pyproject.toml` `[tool.black]` |
| Ruff | Python | `ruff.toml`, `pyproject.toml` `[tool.ruff]` |
| gofmt | Go | `go.mod` |
| golangci-lint | Go | `.golangci.*` |
| rustfmt | Rust | `Cargo.toml`, `rustfmt.toml` |
| Clippy | Rust | `Cargo.toml` |
| clang-format | C / C++ | `.clang-format` |
| google-java-format | Java | never auto-detected; runs only with "use defaults" |

Each tool is launched with the project's own copy (`node_modules/.bin`, a venv), then Cloth's installed copy
(ruff, biome, golangci-lint, google-java-format), then PATH.

### Settings (`CodeChecks`)

Defaults: `{when: 'agent', fix: true, noSetup: 'skip', off: ['golangci-lint', 'clippy']}`.

| Setting | Values |
|---|---|
| `when` | **agent**: the agent is told to run them before finishing (`agentInstruction` lists the exact commands for the folder's configured tools). **cloth**: Cloth runs them on the changed files after every write or edit (`checkChanged`) and adds what they did and found to the tool result. **off** |
| `fix` | Formatters rewrite and linters apply safe fixes; off means report only |
| `noSetup` | A folder with no config: skip, or use Cloth's copies with their defaults (tools that `worksWithoutConfig`) |
| `off` | Tools switched off |

`plan(root, files, checks, toolsDir)` groups the changed files by tool, and reports tools that are configured
but not installed (`missing`), which the Settings page offers to install. `runTool` runs each with a timeout.

In **container** chats Cloth's checks are off (`codeChecks: !scope.container`). The container has its own
tools, and the agent is told to use them.

## Coding rules (instructions)

`codingRulesSection` adds `## Coding rules` to the system prompt of any agent working in a folder:
1. For an agent that can change files, Cloth's built-in **`CODING_RULES`**: return early with guard clauses;
   full names, not abbreviations; name important numbers; add to an existing file before creating one; declare
   variables where first used, as `const`; comment only why. When the folder has notes: "Where the project notes
   below disagree, the project notes win."
2. The folder's **`AGENTS.md`**, else **`CLAUDE.md`**, else GitHub Copilot's **`.github/copilot-instructions.md`**
   (the first one found, at most 12,000 characters). This is where a project's own conventions go.
3. A note that changed files are checked against the ast-grep rules, when any exist.

There is no setting for these any more: the free-text Coding rules setting was removed (a value saved by an older
version is ignored). The rules were chosen by an A/B test of the same coding tasks with and without them, on a
local 9B model: about 7x fewer restating comments and fewer deeply nested functions; the rule to declare
variables at the top of a function had no effect and was replaced.

## Tests

`lsp`, `lsp-install`, `ast`, `rules`, `gate`, `builtin-rules` (every rule's flagged and allowed examples, and every copy
compiling in its language), `formatters` and `formatter-install.net` (network; downloads real
binaries) (all `tests/<name>.test.ts`).
