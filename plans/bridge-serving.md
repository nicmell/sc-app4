# Plan: sirv in the Node bridge, and the list of the plugins at GET /plugins/

## Context

On 2026-12-06, after PR #25, the user asked for three changes and took my advice on each:

1. The Node bridge serves the files of a built page with `sirv`, not with our own code. The user first named `http-server`. I measured it: its bundle is 583 KB, it does not bundle without marking `spdy` external, and its last release is from 2022. `sirv` gives 15 KB with 3 dependencies.
2. The Rust bridge keeps the list of the plugins in memory, made at the start of the app, and serves it at `GET /plugins/`. The page asks it for the list, instead of reading `window.__SC_APP_PLUGINS__`.
3. No Turborepo for now.

Facts that the plan relies on:

- `sirv` 3.0.2 (2025-09-03) is a middleware `(req, res, next)`, so it fits in our `http.createServer` next to the upgrade of the WebSocket.
  - With `dev: true`, it looks for each file at each request, and refuses a path outside the folder. So a new build needs no new start of the server.
  - With `etag: true`, it sends an ETag and `Cache-Control: no-cache`. The browser asks again each time, and gets 304 for a file that did not change. An old `index.html` in the cache cannot point to the deleted files of an older build.
  - `/` gives `index.html`. A missing file calls `next`, where we answer 404. The type of HTML is `text/html;charset=utf-8`, and that of JS is `text/javascript`.
- matchit 0.8.4, the router of axum, accepts `/plugins/` next to `/plugins/{*path}`. `/plugins/` goes to the static route, because a catch-all does not match an empty path.

## Workflow

- Branch `feat/bridge-serving`, from `main`. I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- Before each compile or build, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, I read which processes listen on 1420, 1430, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- In step 3, the real app plays the sine of `main.scd` for about 10 s.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" means every other check.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push, open the PR, and merge it with `gh pr merge --merge`.
- At the end, I remove the JS and TS build outputs, as after the last PRs.

## Step 0: the plans

One commit:

- This plan, as `plans/bridge-serving.md`.
- `plans/roadmap.md`: the target says that the server of the app serves the list at `GET /plugins/`.

## Step 1: sirv in the Node bridge

- `npm install sirv@3.0.2 -w sclang-rpc-bridge` adds it to the dependencies of the bridge, and updates both lockfiles. The 7-day rule of `.npmrc` covers its three dependencies.
- `src/bridge.ts`: with `files`, the server answers GET and HEAD with `sirv(files, { dev: true, etag: true })`. Its `next` answers 404. `serveFile` and the table of media types go.
- `test/bridge.test.ts`: the tests of the files keep their paths, `..%2F` included. They take the types of `sirv`, and a second GET with the ETag gets 304.
- Docs: `docs/bridge.md` and `docs/plugins.md` name `sirv`, the ETag and `no-cache`.

Checks:

- `npm test` passes.
- `npm run build` passes, and the example builds `dist/server/index.mjs` with no warning. Its size grows by about 15 KB.

## Step 2: the list of the plugins at GET /plugins/

Rust:

- `bridge.rs`: `start` makes the list right after it binds its port, with `plugins::list` and the base `http://127.0.0.1:<port>/plugins/`. The list stays in `Shared`.
- The route `GET /plugins/` answers that list as JSON, with `Access-Control-Allow-Origin: *` and `Cache-Control: no-cache`. A new plugin needs a new start of the app, as now.
- `lib.rs`: the page gets `window.__SC_APP_PLUGINS_URL__`, the URL of the list, instead of the list. It is `null` when the bridge did not start.
- Test in `bridge.rs`: `GET /plugins/` gives the plugins of the folder, with their URLs and the two headers. After a new folder appears on disk, it still gives the list of the start.

The page:

- `src/plugins/manifest.ts`: `checkCatalog(list, url)` checks that the answer is a list of `{ id, url }`. It makes each `url` absolute against the URL of the list. It throws `the list of the plugins at <url> is not a list of { id, url }`.
- `src/plugins/load.ts`: `fetchCatalog(url)` fetches the list and checks it. `loadPlugins` keeps its signature.
- `src/plugins/index.tsx`: with no URL, no plugins. A list that fails goes to the output and to the panel, as `the list of the plugins is not available: <reason>`.
- `src/env.d.ts`: `__SC_APP_PLUGINS_URL__?: string | null`.
- `src/plugins/manifest.test.mjs`: the cases of `checkCatalog`.

The driver of run-sc-app:

- `servePlugins` serves the list at `/plugins/`, made once at its start, and the files at `/plugins/<id>/...`, as the app does. It gives the page `window.__SC_APP_PLUGINS_URL__`.
- `SKILL.md`: the text of `SC_APP_PLUGINS_DIR`, and the test counts.

Docs:

- `docs/app.md`: the start diagram, "The plugins folder" and "The page".
- `docs/plugins.md`: "The plugins folder" and the loading diagram.
- `docs/bridge.md`: the route of the list.

Checks: `cargo test`, `npm test` and `npm run build` pass. The smoke test passes, with its 2 checks of the plugins.

## Step 3: end to end, review and PR

- The smoke test with `SC_APP_PLUGINS_DIR`: the page takes the list from the driver.
- The flow "Plugins in the page of the app, with the real sclang": 440 Hz with no evaluation by hand, then 220 Hz.
- The flow "The built page with its server", from a copy of `dist`: the page of `sirv`, then 440 Hz and 220 Hz.
- The real app under `npm run tauri dev`: `app.sh start`, `app.sh shot`, `app.sh stop`. The slider shows 440 Hz, from the list at `GET /plugins/`.
- The reviewer and the fixes. Then the PR "sirv in the Node bridge, and the list of the plugins at GET /plugins/", and the merge.
- Then I remove the build outputs.

## Verification

- `cargo test`: the route of the list, from memory.
- `npm test`: the files of the Node bridge with `sirv`, the 304, and `checkCatalog`.
- `npm run build`: the server bundle with `sirv`, with no warning.
- End to end: the smoke test, two flows with the real sclang, and the real app with the list served by its bridge.
