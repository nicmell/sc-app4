# sc-app

Tauri 2 IDE for SuperCollider: a Monaco editor, an output panel and a status bar. They reach sclang through a bridge in the app, from WebSocket to the UDP port of sclang, and sclang runs on its own.

- `PLAN.md` is the plan of iteration 1: decisions, contracts between Rust, sclang and the frontend, and known traps.
- `PLAN-2.md` is the plan of iteration 2: the RPC client and the tests of every bridge method.
- `PLAN-3.md` is the plan of iteration 3: the LanguageServer quark in the editor, through our RPC quark. `PLAN-3-1.md`, `PLAN-3-2.md` and `PLAN-3-3.md` are its drafts, with the measurements behind its decisions.
- `PLAN-4.md` is the plan of iteration 4: the `sclang-rpc` package with the RPC library and the WebSocket bridge, and the Tauri app reduced to a window and a bridge.
- `PLAN-5.md` is the plan of iteration 5: RPC over UDP to the language port of sclang, and a bridge between WebSocket and UDP.
- `PLAN-6.md` is the plan of iteration 6: the RPC quark answers in every sclang, without a token, and its names no longer mention Tauri.
- The bridge protocol comes from the research document "sclang: IPC, RPC e un'IDE alternativa" (https://claude.ai/artifact/UUyfXUC3FooTRfd1seg33d), tab "Ponte v3". The tab "Tipi e ponte v2" has the request framing. The document uses the old names of the quark, such as `TauriIPC` and `/tauri/ipc`.
- Code, comments and every message of the app, the scripts and the quark are in English. Only the plan documents are in Italian.

## Commands

- `npm run tauri dev`: runs the app, with the bridge of the app configuration. The Vite of `packages/sclang-rpc/example` serves the editor on port 1420. The editor connects once sclang runs: see `npm run sclang`.
- `npm run dev`: serves the editor alone, for a browser, with the bridge of the app configuration.
- `npm run build`: type-checks `packages/sclang-rpc`, then type-checks and builds the example.
- `npm test`: the unit tests of every workspace, with Node's test runner.
- `cargo test` in `src-tauri`: unit tests.
- `npm run test:sclang`: runs the tests of `packages/sclang-rpc` that start the real sclang, 4 files at a time, then type-checks the messages they recorded against `packages/sclang-rpc/src/protocol.ts`. `SCLANG` overrides the default path `/Applications/SuperCollider.app/Contents/MacOS/sclang`.
- `npm run sclang`: starts `sclang -i rpc` in the terminal, on the UDP port of the app configuration.
- `npm run bridge`: runs the Node bridge between a WebSocket client and sclang, with the app configuration, for the editor in a browser.
- `npm run quark:install` and `npm run quark:uninstall`: link the RPC quark in the class library of sclang, or remove the link. `npm run sclang` and `npm run test:sclang` need the quark installed.

## Dependencies: only versions at least 7 days old

- npm: `.npmrc` sets `min-release-age=7`, which also applies to transitive dependencies, and `save-exact=true`. Use npm, not yarn.
- Cargo has no such setting. Regenerate `src-tauri/Cargo.lock` with a publish cutoff of 7 days ago:

  ```sh
  cd src-tauri
  CUTOFF=$(date -u -v-7d +%Y-%m-%dT%H:%M:%SZ)
  __CARGO_TEST_CHANNEL_OVERRIDE_DO_NOT_USE_THIS=nightly cargo generate-lockfile -Zunstable-options --publish-time "$CUTOFF"
  ```

- Until 2026-12-09, this command fails: pin-project-lite yanked every version up to 0.2.18, and 0.2.19 is newer than the cutoff. Until then, add a new crate with `cargo update --workspace`, then check the publish date of every crate that it adds in the crates.io index.


## Where things are

- sclang side of the bridge: the RPC quark in `quarks/RPC`, installed in sclang and never passed with `--include-path`. Its RPC classes are in `classes/`, which every sclang compiles. The documents and the language server are in `scide_rpc/`, which sclang compiles only with `-i rpc`.
- Bridge client: `SclangClient` in `packages/sclang-rpc/src/client.ts` calls the methods, and `packages/sclang-rpc/test/sclang/` tests every method with the real sclang. `packages/sclang-rpc/src/protocol.ts` holds the message types.
- Bridge: `src-tauri/src/bridge.rs` in the app, and `packages/sclang-rpc/bridge/bridge.ts` in Node, with the same contract. `src-tauri/src/lib.rs` reads the configuration, starts the bridge and opens the window.
- Bridge methods: `API` registers the `rpc_*` methods of `RPC`, `Objects` and `Lang` under `rpc`, and loads the `apis/*.rpc.scd` files of the installed quarks.
- Language server: `LSP` runs the LanguageServer quark behind the bridge, with our `Document` classes in `LSPDocument.sc`. `LspSession` in `packages/sclang-rpc/src/lsp.ts` holds the LSP session, and `example/src/lsp.ts` starts a language client for each connection.
- Editor: the example of `packages/sclang-rpc`. `example/src/connection.ts` connects to the bridge, `example/src/editor/` holds the editor, and `services.ts` there starts the VS Code services. `monaco-editor` is an npm alias of `@codingame/monaco-vscode-editor-api`. Update it together with the other `@codingame/*` packages and `monaco-languageclient`.
- Configuration: `~/Library/Application Support/com.nick.sc-app/config.json`, with `sclang` (the UDP address of sclang), `wsPort` and `token`. The app and the scripts write the missing keys, with a random token.
