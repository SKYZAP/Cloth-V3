# Cloth

An offline desktop AI workbench (Electron, React, TypeScript) with an Android app built from the same renderer.
How each feature works is specified in `docs/cloth/<feature>/README.md`; start with `docs/cloth/architecture`.

## Commands

- `npm run typecheck`, `npm run lint`, `npm test`: all three pass before a change is done. CI runs them on
  Windows, macOS and Linux.
- One test file: `npx vitest run tests/<name>.test.ts`. Live tests are skipped unless `CLOTH_LIVE_DOCKER` or
  `CLOTH_NET_TESTS=1` is set.
- `npm run dev` runs the app from source; `npm run build` writes `out/`, which is what verify-cloth drives.
- `npm run vscode:package` builds the VS Code extension into `release/`.

## Where code goes

- `src/main`: everything with side effects (database, files, processes, network, the agent). The renderer reaches
  it only through `src/main/api.ts`, over the single `cloth:invoke` channel.
- `src/renderer/src`: UI only, and also the phone app. It calls main through `lib/api.ts`.
- `src/shared`: types and pure functions both sides use, imported as `@shared/…`.
- `src/preload`: the `window.cloth` bridge, nothing else. `src/runner`: the separate runner app.
- `src/engine`: the process that runs Cloth's agents for VS Code when the app isn't used. It starts `src/main`'s services;
  `electron.ts` stands in for Electron there.
- `src/vscode`: the VS Code extension (`extension` runs in VS Code, `webview` is its panel, `shared` is both). Its
  manifest is in `vscode/`.
- `tests/`: Vitest in Node, one flat folder.

`npm run lint` enforces the boundaries between these. When a rule should always hold, add it to `scripts/lint.mjs`
with a case in `tests/lint.test.ts` instead of writing it here.

## Proving a change works

- Logic: a test that calls the public function and checks what it returns or stores, not how it gets there.
- Anything a user sees: `npm run verify -- --only <feature>` builds the app, drives it through that feature's
  journey and prints where the evidence is (feature ids in `.claude/skills/verify-cloth/features/map.json`; the
  skill there explains the rest). When the UI changes, update that feature's file in `features/` and its journey
  in the same change; CI warns on a pull request when you don't. The only mock is the LLM (`scripts/mock-llm.mjs`).
  Every journey runs nightly on Linux (`.github/workflows/journeys.yml`).
- Never touch the user's own Cloth: `~/.cloth`, its userData folder or port 7811.
- When the code changes how a feature works, update its spec in `docs/cloth/`.

## Writing

- Commit messages: `type(area): what now happens`, in plain words, for example
  `fix(lemonade): quitting Cloth waits for Lemonade to stop`.
- Code has no comments (`npm run lint` checks). The why goes in the commit message body.
- UI text is plain and short.
