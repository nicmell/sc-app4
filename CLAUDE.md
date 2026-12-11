# sc-app

Tauri 2 IDE for SuperCollider: a Monaco editor, an output panel, a status bar, and the plugins of its plugins folder, which the app loads as ES modules. They reach sclang through a bridge in the app, from WebSocket to the UDP port of sclang. The page asks the app to start sclang as a child process, with the include paths of the plugins.

`docs/` describes the architecture, the app, the plugins, the bridge, the RPC and the workflows.

The bridge protocol comes from the research document "sclang: IPC, RPC e un'IDE alternativa" (https://claude.ai/artifact/UUyfXUC3FooTRfd1seg33d), tab "Ponte v3". The tab "Tipi e ponte v2" has the request framing. The document uses the old names of the quark, such as `TauriIPC` and `/tauri/ipc`. It sends the responses as lines of JSON: since protocol 7 they are OSC messages `/rpc` too, as `docs/bridge.md` says.

Code, comments and every message of the app, the scripts and the quark are in English.

The RPC and the plugins `controls` and `displays` behave like base SuperCollider, or like the windows of JITLib (`JITGui`). They keep the names and the signatures of SuperCollider, and add no behavior of their own. `docs/rpc.md` lists where the RPC still differs.

## Commands

- `yarn tauri dev`: runs the app. Its `yarn dev:tauri` serves the page of the app on port 1420. It also links `appdir/plugins/<id>` to the `dist/lib` of each plugin, and builds each library, then again at each change: a reload of the window takes them, and starts sclang again with their classes. It removes the link of a plugin that left `plugins/`. The app starts the bridge with the dev configuration, and the page starts sclang.
- `yarn dev`: builds the packages, then serves the page of the app alone, on port 1420.
- `yarn dev:plugin <id>`, such as `yarn dev:plugin controls`: builds the packages, then runs `sclang-rpc-cli dev` in `plugins/<id>`: the page of the plugin alone on port 3001, and the Node bridge of `pluginBridge`. The plugin connects once sclang runs: see `yarn sclang <id>`.
- `yarn workspace sclang-rpc-bridge dev`: the Node bridge alone, from the sources, on 57131 for sclang at UDP 57120. The flags `--ws-port` and `--sclang` change both.
- `yarn workspace ui-components dev`: the demo of the shared UI, from the sources, on port 3002.
- `yarn build:packages`: builds `sclang-rpc`, `sclang-rpc-bridge`, `sclang-rpc-cli` and `ui-components` with Rslib. The plugins run `sclang-rpc-cli` from their `dist`, and the app and the plugins take the sheet of `ui-components` from there.
- `yarn build`: type-checks the packages, builds them, then builds the page alone and the library of each plugin, and the app.
- `yarn install`: installs the workspaces. Its `postinstall` sets the hooks of git to `.githooks`, whose `pre-commit` runs `yarn check`. `yarn plugins:install` installs each plugin, which has its own `node_modules` and `yarn.lock`.
- `yarn check`: Prettier, rslint, the type checks of every project and `yarn check:rust`, which runs rustfmt, clippy, cargo-deny and cargo-machete in `src-tauri`. `yarn audit` checks the advisories of the npm registry and of Cargo.
- `yarn format` and `yarn lint`: Prettier writes every file that it formats, and rslint lints every project. `docs/development.md` tells how to run `rslint --fix`: the fixes of three rules change what the code does.
- `yarn test`: the unit tests of every workspace, of the app and of `scripts/`, with Rstest. Then it builds the packages, and runs the unit tests of each plugin with `rstest`.
- `cargo test` in `src-tauri`: unit tests.
- `yarn test:sclang`: runs the tests of `packages/sclang-rpc` that start the real sclang, 4 files at a time, then type-checks the messages they recorded against `packages/sclang-rpc/src/protocol.ts`. Then it builds the packages, and runs the tests of `plugins/controls/test` and `plugins/displays/test`. Each one starts sclang with the include paths of its plugin, and scsynth. The tests run the `sclang` of the `PATH`, and `SCLANG` overrides it.
- `yarn sclang <id>`: runs the `yarn sclang` of `plugins/<id>`, which is `sclang-rpc-cli sclang`: `sclang -i rpc` in the terminal, on the UDP port of `bridge.config.json`, with the include paths of `plugin.config.ts`. It runs the CLI from `dist`, so `yarn build:packages` comes first. It runs the `sclang` of the `PATH`, and `SCLANG` overrides it. SuperCollider.app puts no `sclang` on the `PATH`. The app runs the `sclangPath` of its configuration instead.
- `yarn quark:install` and `yarn quark:uninstall`: link the RPC quark in the class library of sclang, or remove the link. The app, `yarn sclang` and `yarn test:sclang` need the quark installed.
- `.run/`: the run configurations of RustRover, for the common commands above and the builds of the macOS app.

## Dependencies: only versions at least 7 days old

- Yarn: `.yarnrc.yml`, in the root and in each plugin, sets `npmMinimalAgeGate: 7d`, which also applies to transitive dependencies, and `defaultSemverRangePrefix: ""`. Use Yarn 4 through Corepack, which reads its version in `packageManager`, not npm.
- Cargo has no such setting. Regenerate `src-tauri/Cargo.lock` with a publish cutoff of 7 days ago:

  ```sh
  cd src-tauri
  CUTOFF=$(date -u -v-7d +%Y-%m-%dT%H:%M:%SZ)
  __CARGO_TEST_CHANNEL_OVERRIDE_DO_NOT_USE_THIS=nightly cargo generate-lockfile -Zunstable-options --publish-time "$CUTOFF"
  ```

- Until 2026-12-09, this command fails: pin-project-lite yanked every version up to 0.2.18, and 0.2.19 is newer than the cutoff. Until then, add a new crate with `cargo update --workspace`, then check the publish date of every crate that it adds in the crates.io index.

## Where things are

- sclang side of the bridge: the RPC quark in `quarks/RPC`, installed in sclang and never passed with `--include-path`. Its RPC classes are in `classes/`, which every sclang compiles. The documents and the language server are in `scide_rpc/`, which sclang compiles only with `-i rpc`.
- Bridge client: `SclangClient` in `packages/sclang-rpc/src/client.ts` calls the methods, and `packages/sclang-rpc/test/sclang/` tests every method with the real sclang. `packages/sclang-rpc/src/protocol.ts` holds the message types, and `guards.ts` a type guard for each, which checks the answers of sclang. `Listeners` in `listeners.ts` holds every set of listeners. `connectSclang` and `createSclangService` hold the connection of a page, and `sclang-rpc/react` gives it to React components.
- Bridge: `src-tauri/src/bridge.rs` in the app, and `packages/sclang-rpc-bridge/src/bridge/bridge.ts` in Node, with the same contract, which `docs/bridge.md` holds. `src-tauri/src/lib.rs` reads the configuration, starts the bridge and opens the window. Its command `start_sclang`, which the page calls, starts sclang with `sclang.rs`. The Rust bridge also serves the plugins folder of the app, with `plugins.rs`.
- Shared UI: the workspace `packages/ui-components`. Its `src/design/` holds the components of its own, a folder each: `Knob`, `Fader` and `RockerSwitch`, which wrap the controls of audio/ui, and `ZoomFrame`, `StatusBar` and `LogView`. The shadcn CLI of the package, `yarn workspace ui-components shadcn`, copies the files of audio/ui into `src/components/audio-ui/`, and those of shadcn/ui into `src/components/ui/`. `installed.json` lists the items of those copies, with their files. `src/index.ts` also exports some of those copies as they are, such as `ToggleGroup` and `ParameterField`. `src/styles.css` holds the theme, with its light and dark tokens. `example/` holds the demo, with a module for each component in `example/demos/`. The page of the app holds the one copy, a shared module of the plugins. Its README describes it.
- Tools of a plugin: the workspace `packages/sclang-rpc-cli`, the CLI `sclang-rpc-cli` with the commands `dev`, `build` and `lib`, in `src/cli.ts`. `src/commands.ts` calls `createRsbuild` and `createRslib`, and adds the Rsbuild plugins of `src/rsbuild`, `pluginBridge` and `pluginLibrary`, and the plugin of Module Federation. The contract is `sclang-rpc-cli/plugin`. Its README describes them. The workspace `packages/sclang-rpc-bridge` holds the Node bridge, in `src/bridge`, and `server.ts`, the bridge alone.
- Bridge methods: `API` registers the `rpc_*` methods of `RPC`, `Objects` and `Lang` under `rpc`, and loads the `apis/*.rpc.scd` files of the installed quarks. A plugin adds its own methods with an `apis/<namespace>.rpc.scd` file in one of its include paths, as `plugins/displays` does for its scope.
- Language server: `LSP` runs the LanguageServer quark behind the bridge, with our `Document` classes in `LSPDocument.sc`. `LspSession` in `packages/sclang-rpc/src/lsp.ts` holds the LSP session, and `src/lsp.ts` starts a language client for each connection.
- Editor: the page of the window, in `src/` at the root, with `index.html` and `rsbuild.config.ts`. `src/connection.ts` connects to the bridge, `src/editor/` holds the editor, and `services.ts` there starts the VS Code services. `monaco-editor` is an npm alias of `@codingame/monaco-vscode-editor-api`. Update it together with the other `@codingame/*` packages and `monaco-languageclient`.
- Plugins: `src/plugins/` reads the `mf-manifest.json` of each plugin of the plugins folder. It registers the library as a remote of the runtime of Module Federation, which gives the library the shared modules of the page. When a slot first shows a widget, it loads the expose of that widget with `loadRemote`. It renders the component in the tree of the page, under the `SclangRpcProvider` of `src/main.tsx`. `plugins/controls` holds the fader, the knob, the rocker switch and their sine. `plugins/displays` holds the scope, and `plugins/template` the start of a new plugin. Each plugin is a project of its own, outside the workspaces, with `portal:` links to `packages/`, and its own `.yarnrc.yml` and `yarn.lock`. The root takes as a plugin each folder of `plugins/` with a `plugin.config.ts`, and `scripts/plugins.ts` runs yarn in each one. `docs/plugins.md` describes them.
- Configuration of the app: a `config.json` file, whose keys `docs/app.md` lists. The app writes the missing keys with their defaults. The release app reads `~/Library/Application Support/com.nick.sc-app/config.json`.
- Dev configuration: `appdir/config/config.json`. The `tauri` script sets `SC_APP_DIR` to `appdir`, and a debug build reads its configuration in `SC_APP_DIR/config`, and its plugins in `SC_APP_DIR/plugins`. A release build ignores `SC_APP_DIR`, and reads its plugins in `~/Library/Application Support/com.nick.sc-app/plugins`. Git keeps only `appdir/.gitignore`.
- Configuration of a plugin: `plugin.config.ts` at its root, which `sclang-rpc-cli lib` reads in Node. Its `widgets` are keyed by id, and each imports its component in a function, `component: async () => await import(...)`. `widgetModules` of `packages/sclang-rpc-cli/src/widgets.ts` calls each function under a hook of `module.registerHooks`, which records the module and loads nothing. The library is a remote of Module Federation, with the expose `./<id>` for each widget. Its `mf-manifest.json` holds the data of the app in `metaData.scApp`. The type check of the plugin checks the rest: `pluginTypeCheck()` in the `rslib.config.ts` of each plugin. Its `includePaths` lists the folders of its sclang code: the library holds a copy of each, and the app gives them to sclang with `--include-path`. The plugin keeps `rsbuild.config.ts`, for `sclang-rpc-cli dev` and `build`, and `rslib.config.ts`, for `sclang-rpc-cli lib`, in their default places. Its `bridge.config.json` holds the options of the bridge: `pluginBridge` defines `SCLANG_RPC_URL` from them, the URL of the bridge of the page alone.
- Checks: `rslint.config.ts`, `tsconfig.base.json`, `.prettierignore` and `.editorconfig` at the root. In `src-tauri`, the tables `[lints]` of `Cargo.toml`, `clippy.toml`, `deny.toml`, `rustfmt.toml` and `rust-toolchain.toml`. `docs/development.md` gives their reasons.
- Tests: `rstest.config.ts` at the root lists the projects of Rstest: the `rstest.config.ts` of each package, the app and `scripts/`. `packages/sclang-rpc/rstest.sclang.config.ts` runs the tests with the real sclang. `controls` and `displays` hold their projects in their own `rstest.config.ts`. `docs/development.md` describes them.
- Plans: `plans/roadmap.md` holds the target of the plugins and the order of the next phases. The other files of `plans/` hold the plan of each branch.

## Gotchas

- In a sclang with `--include-path`, such as the app's or `yarn sclang`, `Quarks.install` and `Quarks.uninstall` store those folders in `sclang_conf.yaml`. Every sclang then compiles the classes of the plugins. Install quarks from SC IDE, as `docs/plugins.md` says.
- The page of a plugin alone points to port 57131, where the bridge of the app listens while the app runs. If that page is open in a browser, it takes the bridge from the app. The app then shows that another window took the bridge, and the `hello` of the page releases every handle and subscription of the app. Reload the window of the app to take the bridge back.
