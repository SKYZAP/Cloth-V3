# Permissions and safety

What an agent may do without asking, what makes an action "risky", how approvals and questions pause a run,
checkpoints with undo, and the other safety layers: path confinement, containers, secrets and trust.

## Code map

| File | Role |
|---|---|
| `src/shared/permissions.ts` | `permissionCaps()`, `asksBeforeRisky()`, legacy switch migration. **The one place a mode turns into tool switches** |
| `src/main/agent/risk.ts` | Pure risk classification of commands and paths (`commandRisks`, `commandRisk`, `pathRisk`, and the `*Resolved` variants that follow links) |
| `src/main/agent/risk-publish.ts` | Commands that publish, or change what others see (`publishReason`) |
| `src/main/agent/risk-text.ts` | The `RISK` reasons and the plain title and detail of each (`describeRisks`) |
| `src/main/agent/safe-part.ts` | `safePart()`: the start of a command that can run without the risky rest |
| `src/main/agent/workspace.ts` | `confine()`, `ask()` in the change pipeline, `ApprovalService`, `CheckpointStore`, `PLAN_REFUSAL`, `NEEDS_PERSON` |
| `src/main/agent/chat-text.ts` | `permissionSection()` (what the model is told) |
| `src/main/agent/chat.ts` | `approvePlan`, `undoChange`, `migrateAutoToManual` |
| `src/renderer/src/lib/permissions.ts` | `cyclesPermission`, `nextModePatch`, `planStatus` for the mode picker |
| `src/main/web/trust.ts`, `src/main/mcp/*` | Network certificates; trusting MCP servers |
| `src/main/core/secret-fields.ts` | Encrypting secrets inside settings |

## Permission modes

`Permissions = 'auto' | 'manual' | 'plan'`, stored per chat (`ChatSession.permissions`).

| Mode | Files | Commands | Asks before | Told to the model |
|---|---|---|---|---|
| **Auto** | write | yes | nothing (risky actions included) | "nothing needs approval… take risky actions only when needed" |
| **Manual** (default) | write | yes | **risky** actions only | "risky actions pause until the user OKs them… batch them, don't retry a declined one" |
| **Plan** | read | no | (everything refused) | "explore, then call `present_plan` once and stop" |

`permissionCaps(p)`:
- `plan` → `{fileAccess: 'read', shell: false, autoApprove: 'none'}`;
- everything else → `{fileAccess: 'write', shell: true, autoApprove: 'all'}`.

So Auto and Manual differ **only** in `asksBeforeRisky(p, attended)`, which is true everywhere except an attended
chat in Auto. An unattended run (automations, board tickets with nobody watching) always counts as asking, and
since there's nobody to ask, it refuses risky actions.

- `access` remembers Auto or Manual while a chat is in Plan mode, so approving a plan or leaving Plan restores it.
- The default mode for new chats is Settings `defaultPermissions`. Picking Auto or Manual in a chat updates it;
  Plan never carries over.
- **Container chats:** nothing inside the container counts as risky (`checkRisk: !scope.container`), because the
  user reviews the copy's changes with Apply or Discard before they reach the real folder.
- **History:**
  - Old chats with `fileAccess`/`shell`/`autoApprove` switches are mapped by `legacyPermissions`: a container
    becomes auto, a read-only folder without a shell becomes plan, everything else manual.
  - `migrateAutoToManual` once moved every chat saved as the old Auto (which still asked) to Manual.

### How the model learns the mode

The system prompt is fixed at a chat's first run, so the mode is sent as a **named system section**
(`PERMISSIONS_SECTION`). A new `SystemMessage` with that section is appended only when the text differs from the
last one the agent got (see [chat](../chat/README.md), step 7). Each version says "this replaces anything said
earlier about approvals".

### Plan mode flow

1. In Plan mode the agent has read-only tools plus `present_plan`. Writes and commands throw `PLAN_REFUSAL`.
   Computer use is off.
2. `present_plan({title, goal, steps, files, notes, diagram})` saves the plan and shows a `PlanCard`:
   - `goal` (optional) is what the change achieves, in a sentence or two. `files` (optional) lists
     `{path, change: 'add' | 'change' | 'remove'}`: paths are tidied (`./` and backslashes), and empty or repeated
     paths are dropped.
   - `diagram` (optional) is a Mermaid `stateDiagram-v2` of the states the change adds or changes, following the
     statechart rules: states in the user's words, arrows labelled with events, conditions in `[brackets]`, 20
     arrows at most. The fence is stripped if the model sends one.
   - The plan is written as Markdown to `<config>/plans/<date>-<title>.md` (`plans.ts`, `~/.cloth/plans` next to
     settings): front matter (`title`, `created`, `chat`), then the goal, Steps, Files, States (the diagram) and Notes. Presenting
     a revised plan with the same title in the same chat replaces its file. `plan.file` names it.
   - While it waits, the plan sits on the message box (`PlanPopup.tsx`): the steps, the files that will change, and
     **View Plan**, which opens the goal, steps, files, notes and diagram in a window. The arrow folds it into the
     strip. The transcript keeps a small `PlanCard` that opens the same window; it has no approve buttons.
3. **Approve and start** calls `chat.approvePlan(id, mode)` with the chat's current Permissions (Manual or Auto):
   - sets the mode;
   - starts a run with a hidden `<plan-approval mode="…">` block ("Plan approved. Carry it out… keep the todo list
     current") and the visible text "Approved the plan".
4. **Ask for changes** keeps the plan in view and puts the cursor in the message box. The user's reply makes the agent
   revise and call `present_plan` again; the steps that differ from the last version are marked Changed
   (`lib/plan.ts`).

## Risky actions (`risk.ts`)

`commandRisks(command, ctx)` returns **every** risk in the command as `{id, title, detail, commands, serious}`, one per
kind, in the order they appear. `commandRisk` returns the first one's reason string, or null. Everything is a **pure function** of the command
text and context (folder, current directory, shell, platform, home folder), so it's thoroughly unit tested.
`commandRisksResolved` / `commandRiskResolved` / `pathRiskResolved` add one disk look to follow links.

### Parsing

`parseCommand(command, shell)` splits the command into segments on `;`, `&&`, `||`, `|` and newlines, and handles
quotes, redirects (`>`, `>>`, `2>`), PowerShell parameters (`PATH_PARAMS` vs `VALUE_PARAMS`) and `cd` tracking.
- Commands inside `$(…)`, backticks and `<(…)` are looked into, and so are the bodies of loops and conditions.
- Wrapped commands are looked into: `bash -c`, `sh -c`, `cmd /c`, `powershell -Command`, `Invoke-Expression`.
- A `cd` to somewhere that can't be worked out sets `unknownCwd`, after which relative paths count as outside.

### What counts as risky

Reasons come from the `RISK` table.

| Category | Examples |
|---|---|
| Outside the folder | `rm`, `mv` or a write whose target resolves outside the chat's folder (`..`, `~`, `$HOME`, `%USERPROFILE%`, absolute paths; case-insensitive on Windows). A path built from a variable counts as outside. `/tmp`, `/var/tmp` and `/dev/null` are fine |
| Broad deletes | Recursive delete of `/`, a drive root, home, a parent of the folder, or the folder itself (`rm -rf .`, `Remove-Item * -Recurse`) |
| Git | `push` (and force push), `reset --hard`, `clean -f`, `checkout -- path` / `restore`, `config --global/--system` |
| Publishing | `npm/pnpm/yarn/bun publish`, `unpublish`, `deprecate`, tags, owners and access; `cargo publish`/`yank`; `twine upload`; `uv`/`poetry publish`; `gem push`/`yank`; `docker`/`podman push` and builds that push. A dry run isn't risky where the tool has one: `yarn publish` has none, so it asks |
| GitHub | In `gh pr`, `issue`, `release`, `repo`, `workflow`, `run`, `secret`, `variable`, `label`, `gist`, `project`, `cache`: everything except the known reading commands (view, list, status, diff, checks, checkout, clone, download, watch…). `gh pr create --dry-run` asks, because it can still push. `gh api` with a method other than GET or HEAD, or with fields or `--input` and no GET, which includes GraphQL reads |
| Installs | `npm/pnpm/yarn/bun add|install <pkg>` or `-g`; pip, uv, poetry, pipx, conda, gem, cargo, go, composer, dotnet; system package managers (apt, dnf, brew, winget, choco, scoop, `Install-Module`…). A bare `npm install` (restoring the lockfile) isn't risky |
| Network | `curl`, `wget`, `iwr`, `irm`, BITS, `certutil -urlcache` to anything but localhost / `host.docker.internal`; above all piping a download into a shell (`curl … \| sh`, `iex (irm …)`) |
| Elevation | `sudo`, `doas`, `su`, `pkexec`, `runas`, `gsudo`, `Start-Process -Verb RunAs` |
| Power | `shutdown`, `reboot`, `Restart-Computer` … |
| Disks | `mkfs`, `fdisk`, `parted`, `diskpart`, `Format-Volume`, `dd of=/dev/…` |
| System | `setx`, registry (`reg`, `HKLM:`/`HKCU:`), machine environment variables, `npm/yarn/pip config set`, execution policy, services, firewall, crontab, user accounts |

The list deliberately errs towards asking: a false alarm costs one click, a miss can cost the user's files.

File writes from `write`, `edit` and `ast_edit` are also checked with `pathRiskResolved(root, abs, 'write')`. This
catches a path that stays inside the folder by name but is a link pointing out of it.

### The safe part (`safe-part.ts`)

`safePart(command, ctx)` returns `{command, rest}` when the **start** of a command can run without the rest, or null.
It is deliberately strict, because approving it must never run a risky part:
- The command must split exactly: only `&&`, `;` or a new line between plain words and simple quotes. A pipe, `||`, `&`,
  `$`, a backtick, a redirect, a bracket, a backslash, a here-document, an assignment, a shell keyword or an open quote
  means no offer.
- Each part of the start must be on a short list (readers, `git status/diff/log/show/add/commit`, test, lint and build
  scripts) with no detected risk. A `cd` must stay in the folder.
- What is left must hold a risk. If everything is risky (an install and a push), there is no safe part.
- Never on Windows or in PowerShell.

Main works it out, keeps it on the approval, and works it out again after the click; if it changed, nothing runs. The
model is told which part did not run.

## Approvals

`ApprovalService` (`workspace.ts`), one per app:

- `request(input, signal)`:
  - creates a `PendingApproval {id: apr_…, sessionId, toolCallId, kind: write|edit|command|computer|mcp…, path, diff, added, removed, command, risk, risks, safePart}`;
  - emits `chat/approval` and returns a promise for `allow | deny | always | safe`;
  - a stopped run (aborted signal) resolves to deny;
  - `onWait(sessionId)` tells computer use to hand the screen back while waiting.
- `resolve(id, decision)`, from `chat.resolveApproval`, emits `approval-done`. `safe` is refused when the approval has no `safePart`.
- `cancel(sessionId)` denies everything pending for a chat (stop or delete).

In the UI an approval card (`ApprovalCard.tsx`) shows the diff or the whole command, and every risk with the part of the
command it comes from, with:
- **Run** (Y; Apply for a file, Allow for a tool);
- **Run only the safe part** (1), only when there is one, naming what runs and what is left out;
- **Deny** (N): one click. A `Denied.` row then offers an optional box to say what to do instead, which reaches the
  model as a nudge, or as a message when the run is over;
- **Always** (A): shown as "Switch to Auto" on a risky action. It calls `onAlways('edits' | 'all')`, which switches
  the chat's mode so it stops asking.

What the model hears back:
- **Deny** throws "The user declined… Do not retry; ask the user how to proceed."
- **No one to ask** (no chat, no approvals) throws `NEEDS_PERSON`: "This needs approval and nobody is here to
  give it; report it instead."

### Questions

`ask(input, signal)` / `answer(id, text|null)` back the `ask_user` tool and Build mode rounds. A skipped question
resolves to `null`. A stopped chat rejects the question, which ends the tool call.

### Automations and allowlists

Automations run with no chat. A command runs only if it's in the automation's `commandAllow` list
(`commandAllowed`: one command at a time, no chaining or redirects). Otherwise the automation must run in a
container.
- A risky command on the allowlist runs only if the allowlist explicitly covers it (`allowCovers`); otherwise it's
  refused.
- See [automations](../automations/README.md).

## Checkpoints and undo

`CheckpointStore(dataDir/checkpoints)`:
- **Recording:** each tool call that changes files records `{abs, before, after}` per file in
  `checkpoints/<session>/<toolCallId>.json`. A file changed twice in one call keeps its *first* `before`.
- **Undo:** `undo(sessionId, toolCallId, force)` restores in reverse order. A file that didn't exist before is
  deleted.
- **Safety:** it **refuses** if any file has changed since (`now !== after`), unless forced. The UI offers
  "Undo anyway".
- `chat.undoChange` returns the updated messages. The trace's `changes` are marked `undone`, and the Changed files
  list offers per-call and per-file undo.
- `removeSession` deletes a chat's checkpoints when the chat is deleted.

Undo covers file tools only. Commands aren't checkpointed, which is why risky commands ask in Manual mode.

## Path confinement

`confine(root, p, {read})` (`workspace.ts`):
- resolves `p` against the workspace root and follows links with `realpath`;
- refuses anything outside the root;
- read tools may follow `node_modules` links (`DEPENDENCY_DIRS`).

Every folder tool goes through it, so a chat with a folder can't read `~/.ssh` through `read`, even in Auto.
Commands *can* reach outside the folder, which is exactly what the risk check is for.

## Other safety layers

| Layer | Where | What |
|---|---|---|
| Containers | [workspaces-and-containers](../workspaces-and-containers/README.md) | Work on a private copy in Docker; changes come back only through Apply |
| Worktrees | [spec-to-ship](../spec-to-ship/README.md) | Build mode workers build in their own git worktrees and branches |
| Computer use consent | [computer-use](../computer-use/README.md) | First action per chat asks (`kind: 'computer'`); switching it off revokes consent; Plan mode refuses |
| Images from the web | `components/Markdown.tsx › ReplyImage` | Remote images in replies load only on click, because loading one sends its address, which a prompt-injected reply could use to leak data |
| Links and navigation | `main/index.ts` | `will-navigate` is blocked; new windows denied; `http(s)` opens in the system browser |
| Sandboxed renderer | `main/index.ts` | `sandbox: true`, `contextIsolation`, no Node; only `invoke`/`onEvent` cross the bridge, and `makeDispatch` checks `Object.hasOwn` on the namespace and the method |
| Secrets | [architecture](../architecture/README.md) | Provider keys, MCP tokens and headers, tracker tokens encrypted with `safeStorage`; `sealAtRest` migrations; the agent never handles keys (`provider_add` leaves the key empty) |
| Network trust | [web-search](../web-search/README.md) | Settings › Web and network certificate applied app-wide and to child processes; detects TLS inspection (antivirus, proxies) |
| MCP server trust | [mcp](../mcp/README.md) | Servers added by the agent or from presets need trusting before they start |
| Skill safety | [skills](../skills/README.md) | Imported skills are scanned for network, shell, file and prompt-injection lines (`SkillSafetyFinding`) and need a review |
| Custom tool sandbox | [custom-tools](../custom-tools/README.md) | Code tools run in a `vm` sandbox; they may write only where edits are already auto-approved |
| Writing style | `unslop.ts` | Not security, but part of the always-on instructions |

## Tests

`permissions`, `permissions-ui`, `risk` (the bulk: hundreds of command cases across bash and PowerShell),
`workspace` (confinement, checkpoints, approvals), `planning`, `computer` and `mcp-client-trust` (all
`tests/<name>.test.ts`).
