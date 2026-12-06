# Plan: the language server, generic for any IDE and simpler

## Context

`plans/lsp-node-bridge.md` gave the Node bridge the channel of the language server. It also let `lsp.start` reuse the providers that another client of the LanguageServer quark registered. The user asked on 2026-12-06 for three changes:

1. No reference to one IDE: the implementation is generic for any IDE. The tests that need the IDE of the LanguageServer quark go.
2. The quark returns the default capabilities of the LanguageServer quark, and the UI stays as it is.
3. Simpler code. `LSPConnection.enabled` reads `SCLANG_LSP_ENABLE` for us, and our own `SCLANG_LSP_PORT` goes.

The user also decided:

- `WS_PORT` becomes `RPC_PORT` everywhere, the key `wsPort` included.
- One generic test keeps the branch of `lsp.start` that reuses the providers covered.
- No reviewer agent at the end.

## Facts

On 2026-12-06 the page got all eight capabilities that the quark filters today. The UI changed:

- A lens `▶ EVALUATE ———` showed above each block. Its command, `supercollider.evaluateSelection`, does not exist in our editor.
- The context menu got "Go to Definition", "Go to Declaration", "Go to Implementations", "Go to References", "Peek" and "Format Document".
- F12 opened a peek in the editor, with files of the class library and an empty preview, and threw an uncaught promise error.
- Selection ranges and on-type formatting changed nothing visible.

Our own sclang cannot use `SCLANG_LSP_ENABLE`, for three reasons:

- The quark delays `StartUp`, and the RPC with it, until the first `initialize`.
- At its start, the quark opens a UDP port. On a busy port, it kills every scsynth.
- Each `initialize` runs `StartUp` again: the startup file runs again, and the RPC restarts.

## Design

- The quark returns its default capabilities. The page drops the eight capabilities that its editor does not use, so the UI stays as it is.
- The quark keeps the full sync for its own `LSPDocument`, which applies a ranged edit at a byte offset.
- When `LSPConnection.enabled` is true, another client owns the quark, and `lsp.start` reuses its providers.
- The page gives `lsp.start` the port of the channel, always. No environment variable carries it.
- The key `rpcPort` takes the place of `wsPort`. A configuration with the old key fails with a message that names the new one.

## Workflow

- Branch `refactor/lsp-generic`, from `main`. Implement every step on Opus 5.5 at max effort, with no subagent.
- Each step ends with its checks and one commit. Then report in a few lines and go on. If a check fails in a way that this plan does not foresee, stop and ask.
- Before each compile or build, read `ps` and `memory_pressure -Q`. Time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, read which processes listen on 1420, 1430, 3001, 57131, 57132 and UDP 57120. If a process that this session did not start holds one, stop and ask.
- The app must not run during steps 3 and 4, because step 4 renames a key of its configuration.
- No reviewer agent at the end. Open the PR, and merge it with `gh pr merge --merge`. Then remove the JS and TS build outputs, unless an app of the user runs.

## Steps

### Step 0: the plan

This file.

### Step 1: generic names, and the test of the reuse

- The test file of the IDE of the quark, the script of run-sc-app that played the other client, and its flow go.
- In `test/sclang/harness.ts`, the fake client of the quark becomes `QuarkClient`: a client of the LanguageServer quark on its own UDP ports. The option `quarkClient` keeps the IDE of the session.
- A new test runs under `-i rpc` with `quarkClient`. `lsp.start` reuses the providers of the table, and a hover answers on our channel, while the quark client gets nothing.
- `LSP.sc` tests `LSPConnection.enabled`. The messages and the comments of `LSP.sc` and `Objects.sc` name no IDE but `-i rpc`.
- Check: `npm run test:sclang`.

### Step 2: the default capabilities

- `LSP.sc` loses its filter of the capabilities.
- `LspSession` takes `ignoredCapabilities`, and deletes them from the result of `lsp.start` before it answers `initialize`. The page passes the eight capabilities.
- Checks: `npm test`, `npm run test:sclang`, `npm run build`, and a flow: no lens, and no "Go to Definition" or "Format Document" in the context menu.

### Step 3: no `SCLANG_LSP_PORT`

- `lsp.start` requires `port`: `RPC.param` answers -32602 without it. `LspSession` requires it too.
- The app and the command `sclang` of the CLI give sclang only `SCLANG_RPC_PORT`.
- The tests give each `lsp.start` its port.
- Checks: `cargo test`, `npm test`, `npm run test:sclang`, `npm run build`.

### Step 4: `wsPort` becomes `rpcPort`

- In Rust and in TypeScript, the key, its field, its default and its messages.
- The app refuses a stored `wsPort` with `wsPort is now rpcPort`. A plugin refuses `bridge.wsPort` with `bridge.wsPort is now bridge.rpcPort`.
- The driver takes `SC_APP_RPC_PORT`. The dev configuration in `appdir/config/config.json` gets the new key.
- Checks: `cargo test`, `cargo build`, `npm test`, `npm run build` and the smoke test.

### Step 5: docs, the skill and the plans

- The docs, `CLAUDE.md`, the READMEs and the skill: no name of one IDE, no `SCLANG_LSP_PORT`, `rpcPort`, and the eight capabilities that the editor drops, with the reasons.
- The plan of PR #31 takes the name `plans/lsp-node-bridge.md`, with generic words.
- Lint the edited docs.

## Checks of this plan

- `npm test`, `cargo test`, `npm run test:sclang`, `npm run build` and the smoke test.
- The Node bridge with the sclang of the CLI, and the driver with `--real`: completion and hover, no lens, and the context menu as before.
- The real app: its page starts the language client, and completion and hover work through the driver.
- With `bridge.lsp.enabled` false: `/lsp` answers 404, and the page starts no language client.
