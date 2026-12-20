# Run local models

Cloth downloads llama.cpp builds and GGUF models, starts `llama-server` processes ("runners"), and makes each
running model available to chats as a free, local provider. In the UI, runners are rows in **Models › Library**
(source "llama.cpp, this PC"); see [models-and-providers](../models-and-providers/README.md#the-models-section).

## Code map

| File | Role |
|---|---|
| `src/main/run/run.ts` (1,100 lines) | `RunService`: runners (CRUD, start/stop, logs, health), engines (llama.cpp builds), model downloads, Hugging Face search, hardware, exposing runners as providers |
| `src/main/run/engines.ts` | The two llama.cpp sources (`ggml-org/llama.cpp`, `PrismML-Eng/llama.cpp`), asset patterns per platform and backend |
| `src/main/run/hardware.ts` | GPU vendor, the recommended backend, the Mac GPU memory share |
| `src/main/run/hub.ts` | Hugging Face search, quantisation parsing, grouping GGUF files and judging how they fit |
| `src/main/run/gguf.ts` | Reads a GGUF header (metadata only): trained context, layer shape, chat template, reasoning kind |
| `src/main/run/download.ts`, `zip.ts`, `untar.ts` | Resumable downloads, archive extraction |
| `src/renderer/src/pages/models/local.ts` | `useLocal`: runners, their status and downloads, engines and hardware, one copy for the Models section, kept current by `runs` events |
| `src/renderer/src/pages/models/Configure.tsx` | Configure a runner: context slider with the memory it needs, Thinking, and llama-server's options |
| `src/renderer/src/pages/models/EngineDialog.tsx` | The llama.cpp engine dialog |
| `src/renderer/src/pages/models/engineUpdates.tsx` | The weekly update check, its notification, `updateEngine()` and the progress toast |
| `src/renderer/src/pages/run/AddModel.tsx` | Add a model: search Hugging Face, or Add from disk |
| `src/renderer/src/pages/run/Engine.tsx`, `RunnerView.tsx`, `shared.tsx` | Shared pieces: engine status and labels, the memory estimate (`usage`), progress bars, devices |

## Concepts

| Term | Meaning |
|---|---|
| **Engine** | A llama.cpp build: flavour (`official` or `prism`) × backend (`vulkan`, `rocm`, `cuda`, `cpu`, `metal`). Installed in `<data>/runtimes/<flavour>/…` |
| **Runner** | A saved `llama-server` configuration: server path, model (`.gguf`), optional vision projector, device, GPU layers, context size, port, flash attention, sampling, extra args, alias, reasoning, `useInChats` |
| **Built-in runner** | Bonsai: PrismML's Ternary-Bonsai-2-27B (PQ2_0 + mmproj), which needs PrismML's llama.cpp build |

## Storage

- Table `runners`: id, name, builtin, `config` JSON (`CONFIG_KEYS`), timestamps.
- Models downloaded by Cloth go in `<data>/models`.
- Engines go in `<data>/runtimes`.

Settings › Reset can keep both, because they're gigabytes (`MODEL_DIRS`).

## Running a runner

`start(id)`:
1. **Checks, each with a plain-language failure:**
   - a server exists (`resolveServer`: an exe path or a folder holding `llama-server(.exe)`);
   - the model and projector files exist;
   - no other running runner uses the port, and the port is free (`portFree`).
2. Read the model's GGUF header (`gguf.ts › modelMeta`) for its **reasoning kind**: whether the template can turn
   thinking off, or takes effort levels.
3. **`buildCommand`:**

   ```
   llama-server -m <model> [--mmproj <proj>] [--device ROCm0] -ngl <layers> -fa on|off -c <ctx>
     --host 127.0.0.1 --port <port> --alias <alias> [--temp/--top-p/--top-k/--min-p]
     [-t <threads>] [-b <batch>] [--reasoning-budget <n>] <reasoning args> <extra args>
   ```

   - `cwd` is the server's folder, so its DLLs load.
   - `reasoningArgs` turns the runner's reasoning setting (`default`, `off`/`on`, or a level) into template
     arguments.
   - `splitArgs` parses extra args with quotes.
4. **Spawn.** stdout and stderr are split into lines and kept as logs (`logsOf`). `parseTokensPerSecond` reads
   generation speed from the log.
5. **`waitHealthy`:** poll `GET /health` until `{status: 'ok'}`, then state `running`.
6. **`expose(runner)`:** with `useInChats`, register a **transient provider** (`providers.setTransient`): kind
   `openai-compatible`, base URL `http://127.0.0.1:<port>/v1`, the alias as the model, its limits taken from the
   GGUF header, `local: true`, `runnerId`. It appears in every chat's model picker, costs nothing, and disappears
   when the runner stops.
7. **Exit:** `onExit` sets the state and an `explainFailure(lines, code, port)` message. That message recognises
   format errors ("use the build it needs, e.g. PrismML's for Bonsai"), device errors, port conflicts and running
   out of memory.

`stop(id)` kills the process tree. `stopAll()` at quit also cancels downloads. State changes go out on the `runs`
event.

## Engines

| Call | Does |
|---|---|
| `checkEngines()` | Latest releases of both sources from the GitHub API. Optional automatic check (`setEngineAutoCheck`) |
| `installEngine(flavour, backend)` | Download the asset for this platform (`assetPatterns`: Windows zip per backend; macOS tar.gz per chip), extract, record the build |
| `useEngine(flavour, backend)` | Make that build current; runners without their own server path use it |
| `installedEngines()` | Also finds older PrismML downloads and `~/llama-prism` |
| `removeEngine(path)` | Delete a build Cloth downloaded (its `<tag>-<backend>` folder). Refused for the build in use and one a running model uses; models that pointed at it move to the current build |
| `runtimeOptions()` / `downloadRuntime(id, backend)` | The older per-runner runtime download, for Bonsai (`RUNTIME_BACKENDS`: hip-radeon, vulkan, cuda-12.4, cpu) |

The recommended backend (`recommendedBackend`): Metal on a Mac, CUDA for NVIDIA, Vulkan for any other GPU, CPU
with no GPU.

## In the Models section

- **A runner's box** in the Library's details: its state (running with about how much memory, starting, stopped,
  an error, downloading, or what it still needs), Start/Stop, **Configure** and **Show logs**.
- **Configure** (`Configure.tsx`): a context **slider** (`ContextSlider`, up to the trained context) with the memory
  it needs and whether it fits on the GPU (`usage` in `RunnerView.tsx`); Thinking; GPU layers (blank is all),
  CPU threads, batch size, temperature, reasoning budget, port, GPU and extra arguments. **Save and restart**
  restarts a running model; **Change engine** opens the engine dialog. Runner fields `threads`, `batchSize` and
  `reasoningBudget` are new (all optional).
- **llama.cpp engine** (`EngineDialog.tsx`): an update banner, PrismML or Official, the build (Vulkan, ROCm, CUDA,
  CPU, or Metal on a Mac) with a hint for this PC's GPU, the **versions** of that build (the latest release with
  Install; installed ones with Use or In use, and Remove), Check now, **Check for new builds every week**, and **Use
  your own llama-server**. Use and your own server move every model that ran on one of Cloth's builds to it and
  restart the running ones; Bonsai stays on a PrismML build.
- **Updates** (`engineUpdates.tsx`, mounted by the app): with the weekly check on, `checkEngines` runs when the
  last check is a week old. A newer release of the build in use is posted once to the notification log (the bell
  shows an unread count) with **Update now**, **See versions** and **Later**. Updating shows a progress toast; when
  it's done, models that were running on the old build restart on the new one.
- **This PC** (`runs.usage`): CPU load since the last call, physical memory in use (using `vm_stat` app + wired + compressed pages on macOS), and the GPU memory Cloth's running models take — parsed from `llama-server`'s memory logs when available, with a shared KV-quant-aware fallback estimator (`@shared/run-memory`).
- Older versions can't be installed: Install always fetches the newest release.

## Hardware

`hardware()` is cached and tried in this order:
1. the current build's `llama-server --list-devices` (`parseDevices`), which is the most accurate (names and
   memory per device);
2. on Windows, a PowerShell CIM query;
3. on macOS, `sysctl hw.memsize` + CPU brand. Apple GPUs share system memory, and the GPU may use about 70%
   (`MAC_GPU_SHARE`).

`devices(id)` lists the devices a runner's build can use, for the device picker.

## Finding and downloading models (Hugging Face)

1. `searchModels(query)` → `searchHub`: the Hugging Face API, GGUF models, with downloads and likes.
2. `hubFiles(repo, params)` → `groupFiles`:
   - groups the repo's `.gguf` files by quantisation (`quantOf`), keeping shards together;
   - judges each group against the hardware with `fitOf(needBytes(size, params))`: `gpu` (within 95% of VRAM),
     `ram` (spills into up to 60% of system RAM; never on a Mac), or `too-big`;
   - recommends the best quality that fits (`QUALITY` order: Q8_0 down to Q2_K);
   - lists vision projectors.
3. `addHubModel({repo, quant, projector?, name?, params?})` creates a runner and downloads the files with
   `downloadFile`: resumable through `.part` files and HTTP Range, with progress events. `cancelDownload` stops
   it.
4. `hfHubCache` also finds models already in the Hugging Face cache (`HF_HOME`, `~/.cache/huggingface`).

## GGUF metadata (`gguf.ts`)

`readGgufMeta(path)` reads the key/value header without loading tensors. Arrays longer than 1,024 entries (the
vocabulary) are skipped. `modelMeta(id)` exposes:
- trained context;
- layer count and KV shape (for memory estimates);
- the chat template, from which the reasoning kind comes (`null`, toggle, or levels), and what the template
  actually takes (`reasoningOptions`):
  - **levels**: the ones it checks `reasoning_effort` (or a variable named after it) against, as in
    `in ('xhigh', 'medium', 'low')` or `== 'low'`. A template that only prints the level (gpt-oss) gives no list,
    and Low, Medium and High are offered;
  - **default**: from `reasoning_effort|default('xhigh')` or `set reasoning_effort = 'medium'`;
  - **off**: the template reads `enable_thinking`.

### Reasoning

Configure (Models › Library › a runner) has a **Thinking** switch: off is `off`, on goes back to the runner's
level (or `default`). A built-in model with fixed levels can't turn it off. A **reasoning budget** caps the tokens
spent thinking (`--reasoning-budget`, only while thinking is on). The older per-runner Reasoning section offered: Default (named when the template says, "Default is Max for this model"),
Off when thinking can be turned off, then the template's levels (xhigh shows as Max). Bonsai 2.5 gets Default, Off,
Low, Medium and Max. The built-in Bonsai 2 keeps its fixed levels (`RUNNER_LEVELS`) with no Default.

When the runner starts (`reasoningArgs`), a level goes to the template as `--chat-template-kwargs
{"reasoning_effort": …}`. A level the template doesn't take, saved before or from a chat, goes as the nearest one it
does, rounding up (Bonsai 2.5: high → xhigh), because the template stops with an error on anything else. Off is
`--reasoning-budget 0`, which llama.cpp passes to the template as `enable_thinking=false`. Chats see the same levels:
a model that takes only some gets `efforts`, so the chat's effort menu offers just those.

## Tests

`run-models` and `runs` (both `tests/<name>.test.ts`), with stand-in spawn, fetch and exec (`RunDeps`).
`docs/specs/run-local-models/` holds the original feature spec's tickets.
