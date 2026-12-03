# sc-app

Tauri 2 IDE for SuperCollider: a Monaco editor, a post window and a status bar in front of an sclang process that Tauri starts and stops.

- `PLAN.md` is the plan of iteration 1: decisions, contracts between Rust, sclang and the frontend, and known traps.
- `PLAN-2.md` is the plan of iteration 2: the RPC client and the tests of every bridge method.
- `PLAN-3.md` is the plan of iteration 3: the LanguageServer quark in the editor, through our TauriIPC quark. `PLAN-3-1.md`, `PLAN-3-2.md` and `PLAN-3-3.md` are its drafts, with the measurements behind its decisions.
- `PLAN-4.md` is the plan of iteration 4: the `sclang-rpc` package with the RPC library and the WebSocket bridge, and the Tauri app reduced to a window and a bridge.
- The bridge protocol comes from the research document "sclang: IPC, RPC e un'IDE alternativa" (https://claude.ai/artifact/UUyfXUC3FooTRfd1seg33d), tab "Ponte v3". The tab "Tipi e ponte v2" has the request framing.
- Code, comments and every message of the app, the scripts and the quark are in English. Only the plan documents are in Italian.

## Commands

- `npm run tauri dev`: runs the app. The Vite of `packages/sclang-rpc/example` serves the editor on port 1420.
- `npm run dev`: serves the editor alone, for a browser, with the bridge of the app configuration.
- `npm run build`: type-checks `packages/sclang-rpc`, then type-checks and builds the example.
- `npm test`: the unit tests of every workspace, with Node's test runner.
- `cargo test` in `src-tauri`: unit tests.
- `npm run test:bridge`: runs the tests that start the real sclang (`cargo test -- --ignored`, 4 at a time), then type-checks the messages they recorded against the types of `packages/sclang-rpc`. `SCLANG` overrides the default path `/Applications/SuperCollider.app/Contents/MacOS/sclang`.
- `npm run test:sclang`: runs the tests of `packages/sclang-rpc` that start the real sclang, 4 files at a time, then type-checks the messages they recorded against `packages/sclang-rpc/src/protocol.ts`.
- `npm run sclang`: starts `sclang -i tauri` in the terminal, with the address and the token of the app configuration, so the quark connects to the bridge of the app.
- `npm run bridge`: runs the Node bridge between a WebSocket client and sclang, with the app configuration, for the editor in a browser.
- `npm run quark:install` and `npm run quark:uninstall`: link the TauriIPC quark in the class library of sclang, or remove the link. The app and `npm run test:bridge` need the quark installed.

## Dependencies: only versions at least 7 days old

- npm: `.npmrc` sets `min-release-age=7`, which also applies to transitive dependencies, and `save-exact=true`. Use npm, not yarn.
- Cargo has no such setting. Regenerate `src-tauri/Cargo.lock` with a publish cutoff of 7 days ago:

  ```sh
  cd src-tauri
  CUTOFF=$(date -u -v-7d +%Y-%m-%dT%H:%M:%SZ)
  __CARGO_TEST_CHANNEL_OVERRIDE_DO_NOT_USE_THIS=nightly cargo generate-lockfile -Zunstable-options --publish-time "$CUTOFF"
  ```

- The Tauri CLI checks that `tauri` and `@tauri-apps/api` share the same major and minor version. Update them together.

## Where things are

- sclang side of the bridge: the TauriIPC quark in `quarks/TauriIPC`, installed in sclang and never passed with `--include-path`. sclang compiles a `scide_tauri` folder only with `-i tauri`, so every sclang class of this app goes under it.
- Bridge client: `src-tauri/src/rpc.rs` sends the requests, `src-tauri/src/bridge_tests/` tests every method, and `SclangClient` in `packages/sclang-rpc/src/client.ts` calls them from the editor. `packages/sclang-rpc/src/protocol.ts` holds the message types.
- Bridge methods: `TauriAPI` registers the `rpc_*` methods of `TauriIPC`, `TauriObjects` and `TauriLang` under `tauri`, and loads the `apis/*.tauri.scd` files of the installed quarks.
- Language server: `TauriLSP` runs the LanguageServer quark behind the bridge, with our `Document` classes in `LSPDocument.sc`. `LspSession` in `packages/sclang-rpc/src/lsp.ts` holds the LSP session, and `example/src/lsp.ts` starts a language client for each connection.
- Editor: the example of `packages/sclang-rpc`. `example/src/connection.ts` connects to the bridge, `example/src/editor/` holds the editor, and `services.ts` there starts the VS Code services. `monaco-editor` is an npm alias of `@codingame/monaco-vscode-editor-api`. Update it together with the other `@codingame/*` packages and `monaco-languageclient`.
- Configuration: `~/Library/Application Support/com.nick.sc-app/config.json`, with `sclangPath`. The app creates it with the default path on the first start.
