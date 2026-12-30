# Cloth technical specs

How each part of Cloth works under the hood. Each folder holds one spec (`README.md`) with:
- what the feature does;
- where its code lives;
- its data and storage;
- how it works step by step;
- its API surface, limits and constants;
- its tests.

The specs describe the code as it stands (version 1.5.4), and file paths are relative to the repository root.
Start with **architecture**: every other spec builds on it.

## Foundations

| Spec | Covers |
|---|---|
| [architecture](architecture/README.md) | Processes, the single IPC channel and events, services, SQLite and settings storage, secrets, startup and shutdown, environment variables, build |
| [permissions-and-safety](permissions-and-safety/README.md) | Auto / Manual / Plan, risky-action classification, approvals and questions, checkpoints and undo, path confinement, other safety layers |
| [onboarding-and-settings](onboarding-and-settings/README.md) | First-run setup, importing from other tools, every settings group, the dependencies report, reset, splash |
| [updates-and-releases](updates-and-releases/README.md) | Self-update with fallback, the release workflow, CI, local checks |

## Chat and agents

| Spec | Covers |
|---|---|
| [chat](chat/README.md) | Sessions, one turn end to end, streaming, queue and nudges, summarising, attachments, titles, the chat list, header and composer |
| [agent-runtime](agent-runtime/README.md) | Tool scope, the system prompt, building the agent, every built-in tool, folder tools, shells, background commands, hub tools |
| [agents-and-subagents](agents-and-subagents/README.md) | Saved agents, the `task` tool, access levels, tiers, verifiers, headless runs |
| [spec-to-ship](spec-to-ship/README.md) | The Build mode workflow (stages, documents, worktrees, review) and OpenSpec mode |
| [code-intelligence](code-intelligence/README.md) | Language servers, ast-grep and rule checks, formatters and linters, coding rules |
| [computer-use](computer-use/README.md) | Screen, mouse and keyboard control, consent, limits, the failsafe |
| [images](images/README.md) | `generate_image`, image storage, the `cloth-image://` protocol |

## Where agents work

| Spec | Covers |
|---|---|
| [projects](projects/README.md) | Projects, their defaults and instructions, the Automation project |
| [workspaces-and-containers](workspaces-and-containers/README.md) | Folders, Docker containers on a private copy, review and apply, port forwarding |
| [side-panel](side-panel/README.md) | Setup, Files, Terminal, Git (multi-repo) tabs and the stacked layout |

## Models and knowledge

| Spec | Covers |
|---|---|
| [models-and-providers](models-and-providers/README.md) | Provider kinds, model listing and limits, effort, completions, embeddings, prices |
| [run-local-models](run-local-models/README.md) | llama.cpp engines, runners, Hugging Face downloads, hardware fit, local providers |
| [knowledge](knowledge/README.md) | Collections, extraction, chunking, FTS5 + vector + RRF search, agentic search, ask |
| [web-search](web-search/README.md) | Obscura and SearXNG, page fetching, network certificates and TLS inspection |
| [skills](skills/README.md) | Skill folders, how agents load them, the skills.sh registry, insights and safety scan |
| [mcp](mcp/README.md) | Cloth as an MCP client (stdio, HTTP, OAuth, approvals) and as an MCP server |
| [custom-tools](custom-tools/README.md) | HTTP, JavaScript, command and prompt tools; the sandbox; agent-made tools |

## Work beyond the chat

| Spec | Covers |
|---|---|
| [automations](automations/README.md) | Scheduled, watched and manual agent runs, reporting, the graph engine |
| [boards](boards/README.md) | Plane, Jira and Cloth boards; tickets that go through Spec → Ship; PRs and check fixes |
| [swatches](swatches/README.md) | Published pages and mockups, the sandboxed share server, chat themes |
| [design-systems](design-systems/README.md) | Token generation, output files, AI generation, use in projects and mockups |
| [app-export](app-export/README.md) | Exporting an automation as a standalone Windows app (Flow Runner) |
| [dashboard](dashboard/README.md) | The usage log, attribution, dashboard statistics, costs |
| [remote-and-mobile](remote-and-mobile/README.md) | The Android app, pairing, the encrypted protocol |
| [vscode](vscode/README.md) | The VS Code extension: connecting, what its panel may call, editor actions, diffs |
| [website](website/README.md) | The public site and its cloth simulation |

## Conventions

- **Names** match the code: `ChatService.run`, `src/main/agent/chat.ts`, and so on. `name()` is a function or
  method; `kv 'key'` is a key in the `kv` table.
- **Constants** are given with their values and names so they can be found with a search.
- **Tests** are listed by file name under `tests/`.
- **Keep these up to date** when a feature changes behaviour: the spec for the area should change in the same
  commit.
