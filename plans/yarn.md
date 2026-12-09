# Yarn 4 in place of npm

## Context

On 2026-12-09 the user asked to move every project of the repo from npm to Yarn 4: the root with its two workspaces, and the example plugin, which is a project of its own. The user took the default choices of the report:

- Corepack installs Yarn, from the field `packageManager` of each project.
- `nodeLinker: node-modules` keeps the folder `node_modules`, which every tool reads now.
- The telemetry of Yarn is off.
- The example installs with its own command, `yarn --cwd plugins/example install`, and not from the `postinstall` of the root.

The work goes on the branch `refactor/yarn`, which exists. The first commit copies this plan to `plans/yarn.md`.

Measured with Yarn 4.19.0 through Corepack 0.35.0, in a folder of the scratchpad:

- `npmMinimalAgeGate: 7d` refused `rstack@0.10.1`, 2 days old: "All versions satisfying "0.10.1" are quarantined". A range that allows 0.10 took 0.9.5, and the gate held for the whole tree of rstack.
- `yarn --cwd <dir>` works.
- In a script, `$PWD` is the folder of the call, not the folder of the package. `$PROJECT_CWD` is the root of the project.
- The shell of Yarn has no `exec`: "command not found: exec".

From the docs and the release notes of Yarn:

- 4.10.0 added `npmMinimalAgeGate`. 4.14.0 made `enableScripts: false` the default, and 4.15.0 made a gate of one day the default.
- Yarn runs no `prepare`. It runs `postinstall` only when the tree of dependencies changed.
- Yarn does not read `package-lock.json`, so it resolves every transitive version again.
- In Yarn, `file:` on a folder copies the folder. `portal:` links it, and installs its dependencies.

Checked in the repo:

- No package in either npm lockfile has an install script, so `enableScripts: false` changes nothing.
- No code reads the environment variables of npm.
- `sclang-rpc`, `sclang-rpc-bridge`, `sc-app` and `sc-app-example` do not exist on the npm registry. Anyone could publish one of them, so no descriptor of these names may reach the registry.
- Yarn 4.19.0 came out on 2026-11-21, so it is older than 7 days.

## Commits

1. Record the plan in `plans/yarn.md`.
2. Switch the root and the example to Yarn 4. The commit must leave a working tree, because the hook `pre-commit` runs the checks with the new package manager.
3. Update the docs, `CLAUDE.md`, the READMEs and the run-sc-app skill.
4. Fill the Done section of the plan, and record the times in the memory `build-timings`.
5. Push the branch and open a PR. The merge waits for the user.

## Step 2: the switch

Before any file changes, make sure that no dev process of the repo runs: `tauri dev`, `rsbuild dev`, `rs lib --watch`, or the app. If one runs, ask the user before stopping it, because the switch removes `node_modules`.

### Files that go

- `package-lock.json` and `plugins/example/package-lock.json`.
- `.npmrc` and `plugins/example/.npmrc`.
- The `node_modules` folders of the root, of the packages and of the example, before the first install with Yarn.

### `.yarnrc.yml`, in the root and in `plugins/example`

```yaml
nodeLinker: node-modules
npmMinimalAgeGate: 7d
defaultSemverRangePrefix: ""
enableTelemetry: false
```

An empty `plugins/example/yarn.lock` makes the example a project of its own. Without it, Yarn refuses a `package.json` under the root project that is not a workspace.

### Manifests

- `corepack use yarn@4.19.0`, in the root and then in the example, writes `packageManager` with the hash of Yarn, and installs.
- The `overrides` of the root become `resolutions`, with the alias of `monaco-editor`. The override of happy-dom goes, in the root and in the example. Yarn installs no peer, so `@rstest/core` takes our happy-dom 21.0.4, with a warning about its peer range at install.
- The dependencies between the workspaces become `workspace:*`: `sclang-rpc` and `sclang-rpc-bridge` in the root, and `sclang-rpc` in `sclang-rpc-bridge`.
- In the example, `file:../../packages/...` becomes `portal:../../packages/...`, so a new build of `dist` needs no install. `resolutions` of the example sends `sclang-rpc` to `portal:../../packages/sclang-rpc`. So the dependency of `sclang-rpc-bridge` on `sclang-rpc` never reaches the registry. If Yarn refuses `workspace:*` through that portal, the bridge keeps `"sclang-rpc": "0.1.0"`, and the resolution of the example still applies.
- The direct dependencies with a range take the version of the npm lockfile, as `save-exact` already asks. Otherwise Yarn would update them during the switch, for example `@tauri-apps/cli` from 2.12.6 to 2.13.0:
  - root: react 19.3.1, react-dom 19.3.1, `@tauri-apps/cli` 2.12.6, `@types/react` 19.3.1, `@types/react-dom` 19.3.0, typescript 6.0.3;
  - `sclang-rpc`: react 19.3.1 and `@types/react` 19.3.1, in its devDependencies;
  - `sclang-rpc-bridge`: `@types/react` 19.3.1;
  - example: react 19.3.1, react-dom 19.3.1, `@types/react` 19.3.3, `@types/react-dom` 19.3.0, typescript 6.0.3.
  - The peer ranges stay ranges.

### Scripts of the root

- `npm run x` becomes `yarn x`, and `npm run x -w w` becomes `yarn workspace w x`.
- `npm --prefix plugins/example run x` becomes `yarn --cwd plugins/example x`.
- `build:packages`: `yarn workspace sclang-rpc build && yarn workspace sclang-rpc-bridge build`, in that order.
- `audit`: `yarn npm audit --all --recursive` for the root and for the example, then `cargo deny check advisories`.
- `tauri`: `SC_APP_DIR="$PROJECT_CWD/appdir" tauri`.
- `sclang`: `yarn --cwd plugins/example sclang`. Yarn passes the extra arguments on.
- `postinstall` takes the two `git config` commands of `prepare`, which goes. The install of the example leaves `postinstall`.

### Script `sclang` of the example

`SCLANG_RPC_PORT=57120 "${SCLANG:-/Applications/SuperCollider.app/Contents/MacOS/sclang}" -i rpc -u 57120 --include-path "$PROJECT_CWD/sclang"`.

The shell of Yarn runs in its own process, so sclang is still the direct child of the command, as with npm and `exec`. The flows of the skill stop sclang with `0.exit` on its stdin. Make sure that `${SCLANG:-...}` works in the shell of Yarn. If it does not, move the default path into the command with a short Node script in `plugins/example`.

### Other callers of npm

- `scripts/dev-tauri.ts`: `spawnSync("yarn", ["lib"], { cwd: "plugins/example" })` for the first build. The two detached processes become `yarn rsbuild dev`, and `yarn lib --watch` in `plugins/example`. Their comments name Yarn.
- `src-tauri/tauri.conf.json`: `beforeDevCommand` is `yarn dev:tauri`, and `beforeBuildCommand` is `yarn build`.
- `.githooks/pre-commit`: `exec yarn run check`, and its comment names `postinstall`.
- `.claude/skills/run-sc-app/app.sh`: `yarn tauri dev`, and its comments.
- `packages/sclang-rpc-bridge/src/bridge/server.ts`: the usage line says `yarn dev`.
- The comments of `scripts/quark.ts` and `packages/sclang-rpc/test/sclang/harness.ts`.
- `.gitignore`: `.yarn/` for the install state of Yarn. `npm-debug.log*` goes, and the comment of `.protocol-check` names `yarn test:sclang`.
- `.prettierignore`: `package-lock.json` goes.

## Step 3: the docs

Each `npm` command takes its Yarn form, as in the scripts above. `npx rslint` becomes `yarn rslint`, and `npx rs preview` becomes `yarn rs preview`.

- `CLAUDE.md`: the Commands, and the section on the 7-day rule. Its npm part becomes: `.yarnrc.yml`, in the root and in the example, sets `npmMinimalAgeGate: 7d`, which also applies to transitive dependencies, and `defaultSemverRangePrefix: ""`; use Yarn 4 through Corepack, not npm. The part on Cargo stays.
- `README.md`: Node 24 with Corepack in place of npm 11, and the two installs.
- `docs/development.md`: Builds, Checks, the audit and the command of `rslint --fix`. A list of the traps of Yarn joins it: `$PWD` in a script, no `exec`, no `prepare`, and the rare `postinstall`.
- `docs/plugins.md`: `portal:` and `.yarnrc.yml` in the example, and the commands.
- `docs/app.md`, `packages/*/README.md`, `quarks/RPC/README.md` and `.claude/skills/run-sc-app/SKILL.md`: the commands. The skill names Node 24 with Corepack in place of npm 11.
- The old plans stay as they are.

## Verification

1. No `package-lock.json` or `.npmrc` stays in git.
2. A fresh install works: `yarn install`, then `yarn --cwd plugins/example install`, each from empty `node_modules`. Record the times.
3. `yarn.lock` resolves `sclang-rpc` and `sclang-rpc-bridge` only to the workspaces in the root, and only to the portals in the example. No entry of these names comes from npm.
4. The versions of the key packages match between the npm lockfiles of `main` and the new `yarn.lock` files: react, react-dom, `@rsbuild/core`, `@rspack/core`, `@rslib/core`, `@rstest/core`, rstack, typescript, `@tauri-apps/cli`, `@tauri-apps/api`, ws, happy-dom, `@codingame/monaco-vscode-api` and `monaco-languageclient`. The commit message lists each one that changed.
5. `yarn check`, `yarn test` with 81 and 10 tests, `yarn test:sclang` with 38 and 11 tests, `yarn build` and `cargo test` pass.
6. `yarn audit` gives no more than npm gave: 48 advisories in the root and none in the example.
7. `node scripts/dev-tauri.ts`, with a temporary `SC_APP_DIR`, serves port 1420. On SIGTERM it frees the port and leaves no `rs lib --watch`. This shows that the process groups still work through Yarn.
8. `yarn sclang` from the root starts sclang with `--include-path` on `plugins/example/sclang`, which `ps` shows, and `0.exit` on its stdin stops it.
9. With the app of the user stopped, and only with the user's go for its ports, `app.sh start`, the smoke of the driver and `app.sh stop`.

## Done

Measured on 2026-12-09, on this branch:

- No `package-lock.json` or `.npmrc` stays in git. Both projects install with `yarn install --immutable` from empty `node_modules`, in 1.9 s and 1.3 s with a warm cache. The first resolution through the gate took 136 s.
- `yarn.lock` resolves `sclang-rpc` and `sclang-rpc-bridge` to the workspaces in the root, and to the portals in the example.
- `yarn check` passes in 16.4 s. `yarn test` passes 81 and 10 tests, and `yarn test:sclang` passes 38 and 11 tests in 47.9 s. `yarn build` and `cargo test` pass.
- `yarn npm audit` finds the packages that npm found on `main`: dompurify, katex and minimatch in the root, and none in the example.
- `dev-tauri.ts` serves port 1420. On SIGTERM it frees the port and leaves no process.
- `yarn sclang` starts sclang on `plugins/example/sclang` with the extra include path, and `0.exit` stops it with its scsynth.
- The headless smoke of run-sc-app passes 20 of 21 checks, as on `main`, with the known failure of `TODO.md`.
- The real app, with the user's go: `app.sh start` ran `yarn dev:tauri`, and opened the window in 21 s. The page connected, sclang started with the classes of the example, and the scope drew both channels. `app.sh stop` left no process.

What changed against the text above:

- `corepack use` in the example wrote nothing there: Corepack walked up to the `package.json` of the root, which had the field. The example got the same `packageManager` by hand.
- Yarn resolves a range to its newest version, and does not reuse the version of a pin, as npm did. That gave second copies: `@rsbuild/core` 2.3.7, `@types/node` 26.6.11, and `vscode-languageserver-protocol` 3.18.7 with `vscode-jsonrpc` 10.0.2 under `monaco-languageclient`. Three `resolutions` keep the copies of npm: `@rsbuild/core` 2.3.5 and `@types/node` 24.19.4 in both projects, and `monaco-languageclient/vscode-languageserver-protocol` 3.18.6 in the root.
- Under Yarn the watch build shows as `rstack/bin/rs.js lib --watch`. The `pkill` patterns of `app.sh` and of the skill name `bin/rs.js`.
- `dev-tauri.ts` passes `--cwd plugins/example` to Yarn, not the option `cwd` of `spawn`.
- `${SCLANG:-...}` works in the shell of Yarn, so the script `sclang` of the example needs no Node script.
