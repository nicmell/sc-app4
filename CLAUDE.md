# sc-app

Tauri 2 IDE for SuperCollider: a Monaco editor, an output panel, a status bar, and the plugins of its plugins folder, which the app loads as ES modules. They reach sclang through a bridge in the app, from WebSocket to the UDP port of sclang. When a page connects, the bridge starts sclang as a child process.

`docs/` describes the architecture, the app, the plugins, the bridge, the RPC and the workflows.

The bridge protocol comes from the research document "sclang: IPC, RPC e un'IDE alternativa" (https://claude.ai/artifact/UUyfXUC3FooTRfd1seg33d), tab "Ponte v3". The tab "Tipi e ponte v2" has the request framing. The document uses the old names of the quark, such as `TauriIPC` and `/tauri/ipc`.

Code, comments and every message of the app, the scripts and the quark are in English.

The RPC and the example plugin behave like base SuperCollider, or like the windows of JITLib (`JITGui`). They keep the names and the signatures of SuperCollider, and add no behavior of their own. `docs/rpc.md` lists where the RPC still differs.

## Commands

- `npm run tauri dev`: runs the app. Its `npm run dev:tauri` serves the page of the app on port 1420. It also links `appdir/plugins/example` to the `dist/lib` of the example plugin, and builds that library, then again at each change: a reload of the window takes it. The app starts the bridge with the dev configuration, and the page of the window starts sclang.
- `npm run dev`: builds the packages, then serves the page of the app alone, on port 1420.
- `npm run dev:plugin`: builds the packages, then runs `sclang-rpc-bridge dev` in `plugins/example`: the bridge, and the page of the plugin alone on port 3001. The page starts sclang, and `dev` writes its own stdin to the stdin of sclang.
- `npm run build:packages`: builds the addon of the bridge in debug, then `sclang-rpc` and `sclang-rpc-bridge` with Rslib. The `bin` of the CLI is in `dist`.
- `npm run build:native -w sclang-rpc-bridge`: builds the addon of the bridge with cargo, into `packages/sclang-rpc-bridge/native`. With `-- --release`, it builds the profile `release-node`.
- `npm run build`: type-checks the packages, and builds them with the release addon. Then it builds the example plugin, its page alone with its server and its library, and the app.
- `npm install`: installs the workspaces, then `plugins/example`, which has its own `node_modules`.
- `npm test`: the unit tests of every workspace, of the app and of the example plugin, with Node's test runner.
- `cargo test --workspace` at the root: the unit tests of `crates/bridge` and of the app.
- `npm run test:sclang`: runs the tests of `packages/sclang-rpc` that start the real sclang, 4 files at a time, then type-checks the messages they recorded against `packages/sclang-rpc/src/protocol.ts`. `SCLANG` overrides the default path `/Applications/SuperCollider.app/Contents/MacOS/sclang`.
- `npm run quark:install` and `npm run quark:uninstall`: link the RPC quark in the class library of sclang, or remove the link. The app, the CLI and `npm run test:sclang` need the quark installed.

## Dependencies: only versions at least 7 days old

- npm: `.npmrc` sets `min-release-age=7`, which also applies to transitive dependencies, and `save-exact=true`. Use npm, not yarn.
- Cargo has no such setting. Regenerate `Cargo.lock`, at the root of the workspace, with a publish cutoff of 7 days ago:

  ```sh
  CUTOFF=$(date -u -v-7d +%Y-%m-%dT%H:%M:%SZ)
  __CARGO_TEST_CHANNEL_OVERRIDE_DO_NOT_USE_THIS=nightly cargo generate-lockfile -Zunstable-options --publish-time "$CUTOFF"
  ```

- Until 2026-12-09, this command fails: pin-project-lite yanked every version up to 0.2.18, and 0.2.19 is newer than the cutoff. Until then, add a new crate with `cargo update --workspace`, then check the publish date of every crate that it adds in the crates.io index.


## Where things are

- sclang side of the bridge: the RPC quark in `quarks/RPC`, installed in sclang and never passed with `--include-path`. Its RPC classes and `LSP` are in `classes/`, which every sclang compiles. Its documents are in `scide_rpc/`, which sclang compiles only with `-i rpc`.
- Bridge client: `SclangClient` in `packages/sclang-rpc/src/client.ts` calls the methods, and `packages/sclang-rpc/test/sclang/` tests every method with the real sclang. `packages/sclang-rpc/src/protocol.ts` holds the message types. `connectSclang` and `createSclangService` hold the connection of a page, and `sclang-rpc/react` gives it to React components.
- Bridge: the crate `crates/bridge`, whose contract `docs/bridge.md` holds. The app links it. In Node, `packages/sclang-rpc-bridge/src/bridge.ts` runs it through the napi-rs addon of `crates/bridge-node`, which `src/native.ts` loads. The root `Cargo.toml` is the workspace of the crates and the app. `src-tauri/src/lib.rs` reads the configuration, and binds the ports of the bridge. Then it starts the bridge with the routes of the plugins folder of `plugins.rs`, opens the window, and stops the bridge at its exit. When a page connects, the bridge starts sclang: `crates/bridge/src/sclang.rs` holds the life of sclang.
- CLI: the workspace `packages/sclang-rpc-bridge`, with the commands `dev`, `build` and `lib`. Its README holds the commands. The same package holds the tools of a plugin: the contract in `sclang-rpc-bridge/plugin`, and the Rsbuild plugin of the page alone in `sclang-rpc-bridge/rsbuild`.
- Bridge methods: `API` registers the `rpc_*` methods of `RPC`, `Objects` and `Lang` under `rpc`, and loads the `apis/*.rpc.scd` files of the installed quarks.
- Language server: `LSP` runs the LanguageServer quark, with our `Document` classes in `LSPDocument.sc` under `-i rpc`, or the classes of another IDE of the quark. When another client owns the quark, `LSP` uses its providers. sclang dials the channel of the language server of the bridge, at the port that the page gives to `lsp.start`: `crates/bridge/src/lsp.rs` holds the channel, at `lsp.port` of the configuration of the app, or at `bridge.lsp.port` of `plugin.config.ts` in the CLI. `LspSession` in `packages/sclang-rpc/src/lsp.ts` holds the LSP session over that channel. If the page has `lspPort`, `src/lsp.ts` starts a language client for each new sclang, on the messages `/lsp` of the WebSocket.
- Stdio: `crates/bridge/src/stdio.rs` reads the stdout and the stderr of sclang into a ring of the last 1 MiB. `bridge.rs` sends the newest 256 KiB of the ring, then each new chunk, to the page in `/stdio`. It writes each `/stdio` of the page to the stdin of sclang. `src/output.ts` shows the chunks, and Cmd+Enter and Cmd+. write to stdin through `connection.sendStdin`. `docs/bridge.md` holds the rules.
- Editor: the page of the window, in `src/` at the root, with `index.html` and `rsbuild.config.ts`. `src/connection.ts` connects to the bridge, `src/editor/` holds the editor, and `services.ts` there starts the VS Code services. `monaco-editor` is an npm alias of `@codingame/monaco-vscode-editor-api`. Update it together with the other `@codingame/*` packages and `monaco-languageclient`.
- Plugins: `src/plugins/` imports the library of each plugin of the plugins folder, with the shared modules of the page in a registry. It renders their components in the tree of the page, under the `SclangRpcProvider` of `src/main.tsx`. `plugins/example` is the example plugin. The plugin is a project of its own, outside the workspaces, with `file:` links to `packages/` and its own `.npmrc`. `docs/plugins.md` describes them.
- Configuration of the app: a `config.json` file, whose keys `docs/app.md` lists. The app writes the missing keys with their defaults. The release app reads `~/Library/Application Support/com.nick.sc-app/config.json`.
- Dev configuration: `appdir/config/config.json`. The `tauri` script sets `SC_APP_DIR` to `appdir`, and a debug build reads its configuration in `SC_APP_DIR/config`, and its plugins in `SC_APP_DIR/plugins`. A release build ignores `SC_APP_DIR`, and reads its plugins in `~/Library/Application Support/com.nick.sc-app/plugins`. Git keeps only `appdir/.gitignore`.
- Configuration of a plugin: `plugin.config.ts` at its root, which the build and the CLI read in Node. `sclang-rpc-bridge lib` generates the module `./plugin` from it, the entry of the library, and the CLI reads the bridge in `bridge`. The `rsbuild.config.ts` of the plugin imports it and passes it to `pluginSclangRpc`. That plugin defines `SCLANG_RPC_URL`, the URL of the bridge of the page alone.
- Plans: `plans/roadmap.md` holds the target of the plugins and the order of the next phases. The other files of `plans/` hold the plan of each branch.

## Gotchas

- The page of a plugin alone points to port 57131, where the bridge of the app listens while the app runs. If that page is open in a browser, it takes the bridge from the app. The app then shows that another window took the bridge, and the `hello` of the page releases every handle and subscription of the app. Reload the window of the app to take the bridge back.
- If that page of the plugin closes, no page remains on the bridge of the app, so sclang stops 5 s later. The window of the app does not reconnect until its reload, which starts a new sclang.
