# Updates, releases and CI

How installed Cloth updates itself, how releases are built and published, and what CI runs.

## Code map

| File | Role |
|---|---|
| `src/main/updates.ts` | `UpdateService`: check, download, install, with the fallback to an older release that has a channel file |
| `src/main/index.ts` | Wires `electron-updater` for installed Windows and Linux builds (`CLOTH_DEV_UPDATES=1` for a run from source) |
| `resources/release-notes.md` | The notes for the next or current release, shown after an update |
| `.github/workflows/release.yml` | Build Windows, macOS and Android and attach them to a GitHub release |
| `.github/workflows/tests.yml` | Typecheck + tests on every push to master and every pull request |
| `.github/workflows/pages.yml` | Publish `website/` to GitHub Pages |
| `.github/workflows/bench.yml` | Release benchmark on the maintainer's self-hosted runner |
| `scripts/release.mjs` | A local release script (build + upload to a draft release) |
| `package.json` `build` | electron-builder config (targets, `extraResources`, publish) |

## Self-update

### Who updates

- **Installed Windows and Linux builds** update themselves (`electron-updater`, the GitHub provider, repo
  `SKYZAP/Cloth-V3`).
- **macOS** needs a signed app to update, so it's `supported: false` there.
- **A run from source** has nothing to replace. `CLOTH_DEV_UPDATES=1` lets it check and download (but not
  install), to try the feed.

### Flow

```mermaid
stateDiagram-v2
  idle --> checking: checkIfDue at launch / Check now
  checking --> none: no newer version
  checking --> available: newer version
  available --> downloading: download, starts at once
  downloading --> ready: downloaded
  ready --> [*]: install = quitAndInstall(silent, restart)
  checking --> error
  downloading --> error
```

- `autoDownload = false` (Cloth starts the download itself, straight after finding an update);
  `autoInstallOnAppQuit = true`.
- `checkIfDue()` at launch checks quietly when the last check (`kv updates.checkedAt`) is older than
  20 hours (`RECHECK_MS`).
- **Fallback:** if the newest release has no channel file yet (`latest.yml` on Windows, `latest-mac.yml`,
  `latest-linux.yml`) because its build is still running or failed, `missingChannelFile(err)` is true.
  `fallbackFeed()` then asks the GitHub API for the newest **published, non-prerelease** release that has the
  file, and checks against it as a generic feed. Updates keep working while a release is half-built.
  `channelFile` can be passed in (tests, and `services.ts` passes it through).
- `install()` runs `quitAndInstall(true, true)`: silent, the same folder, Cloth starts again.
- Progress (`download-progress`) and every state change go out on the `updates` event. The UI shows a badge and a
  "Restart to update" button.
- `isNewer` compares `a.b.c` (pre-release tags compare by their numbers). `updateError` makes errors readable.

## Releases

### Making one

1. Bump the version: `npm version X --no-git-tag-version`; commit "Version X".
2. Write `resources/release-notes.md` (sections like "Chat list", "Faster and steadier", "Also"); commit.
3. Push, then run **Actions › Release › Run workflow** with the version, or
   `gh workflow run release.yml -f version=X`.
   - A manual run creates the release (tag `vX`) if it doesn't exist, otherwise **re-uploads** the installers to
     it.
   - Publishing a release also triggers it.

### `release.yml`

1. **Meta:** work out the version and tag; create the release on manual runs.
2. **Build** matrix:
   - **Windows** (`windows-latest`, x64): NSIS installer `Setup.exe` + blockmap + `latest.yml`.
   - **macOS** (`macos-15`, Apple silicon): `.dmg` + blockmap + `latest-mac.yml`.

   Each runs Node 24 → `npm ci` → stage the sidecars (Obscura, SearXNG, OpenSpec) → **typecheck and the test
   suite** (a release with failing tests isn't published) → build the Flow Runner → `electron-vite build` →
   `electron-builder --publish never` → upload the assets.
3. **Android** (Ubuntu, Java 21 Temurin): build the phone app and attach the APK.
4. **VS Code extension** (Ubuntu): package it with the release's version, once per system, and attach the
   `cloth-vscode-<version>-<system>.vsix` files ([vscode](../vscode/README.md)).

**Test versions.** A version with a dash, such as `2.0.0-alpha.1`, is always marked as a pre-release, whatever the run was
told. Copies on a stable version never update to one. Copies on a test version update to the next test version
(`2.0.0-alpha.2`) and then to `2.0.0`. Their update file is
still named `latest.yml`; the updater looks for `alpha.yml` first and then takes that one.

**Signing is optional.** Without secrets the builds are unsigned, and SmartScreen and Gatekeeper warn.
- macOS: `CSC_LINK`, `CSC_KEY_PASSWORD`, and notarisation secrets.
- Windows: `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`.
- Android: `ANDROID_KEYSTORE…`. Without it the APK uses a throwaway debug key, and can't update over an APK from
  another run.

**Re-running for the same version.** If a build fails, fix it and re-run the workflow for the same version. The
tag must point at the fixed commit: move the tag (`git tag -f vX <sha>`, `git push -f origin refs/tags/vX`), then
re-run. The fallback above means users on older versions aren't broken meanwhile.

## CI

| Workflow | When | What |
|---|---|---|
| **Tests** | Push to master, every PR, manual | Typecheck (`tsc` for node and web) + `vitest run` on GitHub's runners; cancels older runs of the same ref |
| **Website** | `website/**` changes on master | Publish the site to GitHub Pages |
| **Release benchmark** | After the Release workflow finishes, or by hand for a tag | Each release's Cloth modes against OMP on four tasks, scored with hidden tests, published to the benchmark dashboard (`bench/README.md`). Runs on the maintainer's self-hosted runner (label `cloth-pi`, under xvfb), only for the owner's pushes, never PRs |

## Local checks

- `npm run typecheck`, `npm test`.
- `npm run smoke` builds and drives the real app (`smoke.ts`) with `scripts/mock-llm.mjs`.
- `CLOTH_PROBE` probes (`probe-modes.ts`, `probe-specship.ts`) run the agent modes against a real model.

## Tests

`updates` (`tests/updates.test.ts`), with a fake updater and fetch: the fallback feed, states and `isNewer`.
