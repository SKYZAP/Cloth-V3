# Workspaces and containers

Where a chat's agent works:
- **directly in a folder** on this computer;
- **in a git worktree** of that folder's repository, on a branch of its own;
- **in a Linux container** on a private copy of that folder;
- **with no folder at all**.

Build mode workers also get worktrees of their own.

## Choosing where

| Chat setting | Agent works in | Shell | Changes reach the folder |
|---|---|---|---|
| `workspace: null`, `container: null` | Nowhere (no folder tools) | none | none |
| `workspace: <path>` | The folder itself | bash (macOS and Linux), PowerShell plus Git Bash (Windows) | Immediately; undo per change (checkpoints) |
| `worktree: {branch, base, origin, dir}` | A worktree of the folder's repository on `cloth/chat/<title>-<id>` | as a folder chat | Only when you **merge it back** or open a pull request |
| `container: {image, network}` | A copy of the folder (or an empty one) mounted at `/workspace` | bash in the container | Only through **Apply** in the review sheet |
| Build mode worker | A git worktree on its own branch | as the chat | Merged when the worker finishes; see [spec-to-ship](../spec-to-ship/README.md) |

How a chat gets its folder:
- the folder picker in the composer bar;
- the project's folder;
- for chats with no folder, project or container, Settings' `defaultWorkspace`, if it still exists.

The **container** switch (Settings or the composer's folder menu) holds an image (default `node:22`) and whether
the network is on.

## Worktree chats

A chat works in its folder. It moves into a worktree only when its agent asks, with the `work_in_worktree` tool
(`ChatWorktrees.isolate`), to keep its changes apart from changes already waiting on the folder's branch: the
user's work in progress, or another chat's.

The tool is offered (`ChatWorktrees.offered`) when the chat:
- can change files (Chat or Auto mode, not Plan) and isn't in a container or a worktree already;
- isn't a background job's chat (`task` decides that job's worktree) or running Build mode (the flow gives its
  workers their own).

When the agent calls it, it's refused, and the agent works in the folder, unless:
- the folder is in a git repository on a branch, and git doesn't ignore the folder;
- the folder has changes not committed yet, untracked files included. With nothing waiting there's nothing to keep
  apart from.

Moving it:
- creates a worktree under `<dataDir>/worktrees` on a new branch from the folder's last commit, so the changes waiting
  in the folder are not in it;
- points the chat's folder at the worktree, keeps the original in `worktree.origin`, and points the rest of the run's
  tool calls at the worktree;
- tells the agent its branch and base, and not to switch branches or merge.

`/worktree` still starts one by hand, whatever the folder holds.

The composer's folder chip and folder menu don't show the worktree: they keep showing the folder the chat came from
(`worktree.origin`). Only the Git panel does. Its top shows the branch, how far it is ahead of and behind its base,
the uncommitted files, and four ways to end it:

| Action | What happens | The chat afterwards |
|---|---|---|
| **Merge back** | Commits what's left, merges the branch into the base, removes the worktree | Back in the folder |
| **Open a pull request** | Commits, pushes the branch to `origin`, runs `gh pr create` | Stays in the worktree; later work goes to the same PR |
| **Keep the branch** | Commits what's left and removes the worktree; the branch stays | Back in the folder |
| **Discard** (asks first) | Removes the worktree and deletes the branch | Back in the folder |

A chat can switch to another worktree or the main folder without ending its own. Cloth keeps the ones it left in
`leftWorktrees`, so switching back brings the four actions back.

When the folder has uncommitted changes in files the merge would overwrite, the merge is refused, names those files and
keeps the branch.

It can't start while the chat runs, and it refuses folders that aren't git repositories. At start-up Cloth sweeps
leftover worktrees and moves chats whose worktree folder is gone back to their folder.

## Code map

| File | Role |
|---|---|
| `src/main/agent/containers.ts` | `ContainerService`: engine status, the copy, running the container, exec, changes / apply / discard / reset, idle stop, the `dockerCli` wrapper |
| `src/main/agent/chat-worktree.ts` | `ChatWorktrees`: offered and isolate (for `work_in_worktree`), start, status, finish (merge, PR, keep, discard), the start-up sweep |
| `src/renderer/src/pages/chat/Worktree.tsx` | The chat's branch box at the top of the Git panel |
| `src/main/agent/runtime-cli.ts` | Which container program to run: Docker Desktop's `docker`, or Rancher Desktop's `docker` or `nerdctl` |
| `src/main/agent/ports.ts` | `PortService`: opens servers listening inside a container on this computer |
| `src/main/agent/workspace.ts` | Folder tools, path confinement, checkpoints; see [agent-runtime](../agent-runtime/README.md) |
| `src/main/panel/terminals.ts` | Terminals open inside the container when the chat has one |
| `src/renderer/src/pages/chat/ContainerChanges.tsx` | Review sheet: changed files, diff, Apply / Discard, forwarded ports |

## Containers in depth

### Container engine

Container chats run on **Docker Desktop** or **Rancher Desktop**, picked in Settings › Programs Cloth uses
(`containerRuntime`: `auto`, `docker` or `rancher`). `runtimeCli` finds the program and remembers it until the
setting changes (or, while nothing answers, for a minute):

- **Where it looks.** `docker` on the PATH first; then Rancher Desktop's own folder (`~/.rd/bin` and the app bundle
  on macOS, `%LOCALAPPDATA%\Programs\Rancher Desktop\resources\resources\win32\bin` or Program Files on Windows),
  with its `docker` (dockerd mode) and `nerdctl` (containerd mode); then Docker Desktop's (`/usr/local/bin`,
  `/opt/homebrew/bin`, `~/.docker/bin` and the app bundle on macOS, Program Files on Windows). An app opened from
  Finder doesn't get the shell's PATH, which is why the folders are tried. `auto` tries all of these, `docker` only
  Docker's, `rancher` only Rancher's.
- **Which it takes.** The first whose engine answers; else the first installed one, so the error says to start it;
  else plain `docker`, so the error says nothing is installed.
- **nerdctl.** It takes docker's arguments for everything Cloth runs (`run`, `exec`, `inspect`, `start`, `stop`,
  `rm`, `ps`, named volumes); only the engine check differs (`info --format {{.ServerVersion}}`).
- Terminals and port forwarding start the same program.

`status(force)` asks the engine for its version (cached for 15 s) and returns one of:
- available, with the version;
- not running ("Start Docker Desktop or Rancher Desktop");
- not installed.

### The private copy

`prepare(sessionId, folder)` → `copyFrom`:
- The copy lives at `<data>/containers/<session>/workspace`.
- Every file of the folder is copied except:
  - `COPY_SKIP`: `node_modules`, `.venv`, `venv`, `__pycache__`, `.next`, `.turbo`, `target`, `.cache`,
    `.pnpm-store`;
  - anything the folder's `.gitignore` files exclude (the `ignore` package, applied per folder);
  - beyond 200,000 files.
- A **manifest** records each copied file's SHA-1, which is the baseline that changes are measured from.
- A stat cache (size, modified time, hash) skips re-hashing unchanged files. Files modified in the last 2 s are
  never cached, because a same-size edit in the same tick would look unchanged.
- **The chat's folder changes.** The copy is rebuilt from the new folder, but files changed in the copy that are
  still waiting for review are kept. A `moving.json` marker makes this safe across a crash.
- All copy, changes, apply and discard work for one chat runs one job at a time (`serial`): a turn, a terminal
  and the review sheet can all ask at once.

### Running

`ensureRunning(sessionId, {image, network})` → `startOne`. The container is named `cloth-<session>` and labelled
`cloth.session=<id>`.
- **Exists with the same settings** (`container.json`): `docker start` if it's stopped.
- **Otherwise**, `docker rm -f -v` the old one, then:

  ```
  docker run -d --init --name cloth-<session> --label cloth.session=<id>
    -v <copy>:/workspace -v /workspace/node_modules -v /workspace/.venv
    [--network none] -w /workspace <image> sleep infinity
  ```

  - Dependency folders are anonymous volumes, so a Linux `node_modules` never lands in the copy.
  - The image pull can take up to 15 minutes.
  - The image must be an image name (`shared/container-image.ts › imageProblem`), so a Docker option can't be passed as
    one. The folder menu checks it too.
  - When it can't start, the error says the image wasn't found, or gives Docker's own reason without its help line.
- `watcher.started(...)` tells `PortService` to start watching.

### Exec

`exec(sessionId, settings, command, cwd, {onData, signal, timeout})`:
- runs `docker exec` with a small sh wrapper;
- writes the shell's PID to `/tmp/.cloth-cmd-<rand>`, so a stop or timeout can kill exactly that process tree;
- runs `bash -lc` (or `sh -lc` when there's no bash) in `/workspace/<cwd>`.

This is what the `bash` tool uses in container chats (`scope.container.exec`).

### Idle stop

The container stops after 10 minutes without use (`idleMs`). An open terminal calls `keepAlive`. `stopAll()` at
quit stops every Cloth container: by name, with `-t 2`, never prune.

### Review: changes, apply, discard

- `changes(sessionId, folder)` hashes the copy (`scan`, skipping `DIFF_SKIP` = `COPY_SKIP` + `.git`) against the
  manifest. It returns added, modified and deleted files with diffs: text files up to 2,000,000 characters, binary
  files detected by a NUL byte in the first 8 KB.
- `apply(sessionId, paths?)` copies those files (or all) to the real folder and updates the manifest.
- `discard(sessionId, paths?)` restores them in the copy from the folder.
- `reset(sessionId)` throws the copy away and makes it again. `remove(sessionId)` deletes the container and the
  copy (on chat delete).

The review sheet (`ContainerChanges.tsx`) shows the copy's path and image, each file's diff, and per-file and
all-file Apply and Discard.

Because the user reviews everything before it reaches their folder, **nothing in a container counts as risky**.
Container chats from older versions moved to Auto.

## Port forwarding (`ports.ts`)

Docker Desktop can't route to container addresses, so Cloth forwards servers itself:

1. `PortService.started` begins polling every 10 s. `ran(sessionId)` (after a command) triggers an immediate scan.
2. `scanOnce` runs `docker exec <name> cat /proc/net/tcp /proc/net/tcp6`. `parseProcNet` decodes listening
   sockets from their little-endian hex, including IPv4-mapped IPv6.
3. For each new port, find a **forwarder** inside the container:
   - `socat`, `nc`, `node`, `python3` or `python`;
   - if there's none and the network is on, install socat as root (apt, apk or dnf);
   - otherwise an error: `NO_FORWARDER_OFFLINE` / `NO_FORWARDER_INSTALL`.
4. `listen` opens a server on the host's `127.0.0.1` (same port number if it's free, else any). Each incoming
   connection spawns `docker exec -i <name> <forwarder to host:port>` and pipes the socket through
   stdin and stdout.
5. Ports that disappear are closed. The list goes out on the `containers` event and shows in the review sheet
   with links.

The agent is told to start servers in the background listening on `0.0.0.0`, check them with curl, and report the
port: "Cloth opens container servers on the user's PC automatically."

## Terminals in containers

A chat with a container opens its Terminal tabs with `docker exec -it cloth-<session> bash` (or `sh`), in
`/workspace`. See [side-panel](../side-panel/README.md).

## Automations in containers

An automation whose commands mode is `container` runs its agent the same way. That's the way an unattended
agent may run arbitrary commands without an allowlist; see [automations](../automations/README.md).

## Tests

`chat-worktree` (real git in temporary repositories), `containers` (stubbed `DockerRun`), `containers.live` (real Docker; skipped without it) and `ports` (all
`tests/<name>.test.ts`).
