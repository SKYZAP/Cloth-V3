# Local models (real models of every kind)

Models › On this Mac (On this computer off macOS) driven end to end with real, small models: one Lemonade Server model of each kind (reasoning, vision,
embedding, reranking, image generation, upscaling, transcription, classification) and one llama.cpp runner added from
Hugging Face. Proves each kind downloads, lands in the right model lists, loads with its options, does its job, and
unloads. The read-only page checks live in [models.md](./models.md) (`local-table`, `local-settings`, `local-log`).

## Sub-features

Per Lemonade kind (`<kind>` = reasoning, vision, embedding, reranking, image, upscaling, transcription, classification):

- `<kind>-download` Add model › Run one on this Mac › Lemonade catalog › choose the model › Download <size>: the dialog closes, the list shows it, the pill shows `Downloading N%`, then `On disk`;
  Lemonade's `/models` lists it as downloaded.
- `<kind>-listed` chat, embedding and image models reach the `run-lemonade` provider with the right flags
  (`reasoning`, `vision`, `embedding`, `image`); rerankers, speech, classifiers and upscalers are in no model list,
  and nothing but chat models shows in the chat model picker.
- `<kind>-load` Load (llama.cpp recipes: Context window 4096 (chat models: the too-small warning shows, then 32768) › Load with these options): the pill shows `Loaded` and
  Lemonade's `/health` lists it with `recipe_options.ctx_size` 4096 (32768 for chat models). Only chat models offer Open chat; others say what
  Cloth uses them for. On-demand models (upscalers) offer no Load at all.
- `reasoning-memory`, `vision-memory` the memory bar names the loaded model.
- `reasoning-chat`, `vision-chat` Open chat opens a chat on that model and it finishes a real reply to 17 × 3 (more
  than one token; reasoning shows its thinking). Whether the answer is 51 is recorded, not required: tiny models get
  sums wrong.
- `image-generate` Models › All models › the model › Generate an image › Generate: an image appears.
- `upscaling-not-generator` the upscaler is never an image-generation model.
- `<kind>-unload` Unload: pill back to `On disk`, gone from `/health`.
- `reranking-delete` Delete from disk (confirmed) removes the download (only when this run downloaded it).
- `lemonade-log` the Lemonade log tab says Cloth can't read a server it didn't start.

llama.cpp runner:

- `runner-engine` Manage › Settings › Manage builds › Install puts an engine build in this run's CLOTH_HOME.
- `runner-add` Add model › Run one on this Mac › Hugging Face › search `Qwen3-0.6B` › `Qwen3 0.6B unsloth` › Q4_K_M › Download <size>.
- `runner-start` Load: Loaded, the log fills, the memory bar names it.
- `runner-settings` Sampling › Temperature 0.6: the footer says "1 unsaved change: temperature"; Save and restart
  stores `sampling.temp` 0.6 and it runs again.
- `runner-chat` Open chat: it finishes a real reply and shows its thinking (correctness recorded).
- `runner-stop-delete` Unload, then Server › Delete model… › Delete: the runner is gone, its GGUF file stays.

## How to get to it (user POV)

- Sidebar › Models › On this Mac. Image generation: Models › All models › the image model.

## Driving it with journeys.mjs

Preconditions:

- A Lemonade Server reachable by the instance (`lemonade.status` state `running` or `external`); without one every
  Lemonade check is a SKIP. About 4 GB free disk for Lemonade's models, ~0.5 GB in the run's CLOTH_HOME.
- Opt-in: it never runs in a full run. `journeys.mjs --target desktop --only local [--kinds reasoning,image,runner]`.
  `--kinds` limits it to some kinds; `runner` is the llama.cpp part.

- Side effects are read from Lemonade itself (`<url>/health`, `<url>/models?show_all=true`, url from
  `window.cloth.invoke('lemonade.status')`) and from `providers.list`, `runs.list`, `runs.checkEngines`.
- Choose a model, then `Advanced options`: the panel is `section[aria-label="<model> settings"]`; its pill is the text beside the `h2`.
- The chat model picker is the composer button titled "Model and reasoning effort"; its list is
  `[role=listbox][aria-label=Models]`.

## Gotchas

- Lemonade is often the user's own server (port 13305). The journey downloads into it and keeps those models; it
  deletes only the reranker, and only if this run downloaded it. Ask the user before running against their server.
- Lemonade allows one loaded model per kind (`max_models`): loading a second chat model unloads the first.
- The Hugging Face size list shows each quant as a radio inside a `label`; click the label whose first line is the
  quant name.
- "From disk" lists only GGUFs already in Cloth's models folder; "Choose a .gguf file" opens a native picker the
  harness can't drive. That is why the runner comes from Hugging Face.
- Small models are slow to warm up: chat replies get two minutes, image generation five.
- A chat model needs ≥ 24K context in Cloth: the chat prompt is ~13K tokens and pi-ai keeps a 4K margin, so at 16K
  the request goes out with `max_completion_tokens: 1` and the reply is one word with no error. A one-word reply
  ("13k in, 1 out") means the context is too small, not that the model is broken.
- GitHub allows 60 unauthenticated API calls an hour; the llama.cpp engine check uses them. When exhausted the engine
  dialog says so and `runner-engine` fails: wait for the reset (`curl -s https://api.github.com/rate_limit`).
