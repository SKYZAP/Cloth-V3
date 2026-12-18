# Does AGENTS.md change what an agent does?

`node bench/agents-md/run.mjs` gives Claude Code the same tasks on this repository with and without `AGENTS.md`,
and grades what it leaves behind with fixed checks. A line of `AGENTS.md` that changes no check is a line to cut.

Each run gets its own git worktree of `HEAD` (so commit first), with `node_modules` linked from this checkout, and
`claude -p` working in it with a fixed list of tools and a spending cap. The worktree is removed afterwards.

| Flag | Default | What |
|---|---|---|
| `--tasks` | all | Tasks from `tasks.mjs`, comma separated |
| `--arms` | `full,none` | `full` keeps `AGENTS.md`; `none` removes it and `CLAUDE.md`; `minus:<n>` removes one rule; `lines` means one arm per rule |
| `--runs` | 1 | Runs per task and arm. Agents vary from run to run, so use 3 or more before cutting a line |
| `--model` | `opus` | Model for `claude -p` |
| `--budget` | 3 | Dollar cap per run |
| `--list` | | Print the rules with their `minus:<n>` numbers |
| `--dry-run` | | Skip the agent and grade the untouched worktree, to check the bench itself |

Results, with each run's commits and diff, go to `.cloth-dev/agents-md/<time>/`.

A task is a prompt that does not mention the rules, and checks that do: typecheck, lint, a new test that passes, a
`type(area): …` commit, the feature file and spec updated for a UI change, and a hidden test of the behaviour asked for.
