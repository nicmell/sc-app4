# Plan: port, hardcoded capabilities, widgets, and no command bridge

## Context

On 2026-12-07 the user asked for four changes after `plans/lsp-generic.md`:

1. The key `rpcPort` becomes `port`, in the configuration of the app and in `bridge` of `plugin.config.ts`. The driver of run-sc-app keeps `RPC_PORT` and `SC_APP_RPC_PORT`, because `SC_APP_PORT` is the port of its dev server.
2. The page hardcodes the capabilities that its editor uses, in place of a list of the ignored ones.
3. `contributions` becomes `widgets`: the key of `plugin.config.ts`, the types, the module that the build of a library generates, the app, the messages and the docs.
4. The command `bridge` of `sclang-rpc-bridge` goes, because nothing uses it.

## Facts

- The capabilities that the editor used were the defaults of the LanguageServer quark minus eight. Six of them have a UI in the editor: `textDocumentSync`, `completionProvider`, `hoverProvider`, `signatureHelpProvider`, `documentSymbolProvider` and `foldingRangeProvider`.
- The rest has no UI in the editor:
  - Cmd+T opened nothing, so the workspace symbols stay unused.
  - `executeCommandProvider` only registers commands that nothing calls.
  - The language client ignores the four custom capabilities of the quark.
- The page cannot know which `LSPDocument` the sclang uses. So its capabilities ask for full sync, `change: 1`. In full sync, vscode-languageclient sends the whole text at most every 250 ms while typing, and before each request. Our `LSPDocument` takes a change of the whole text.

## Design

- `lsp.start` registers the providers, or leaves those of another client of the quark, and returns nothing. The quark computes no capabilities.
- `LspSession` answers `initialize` with the capabilities that the page gives it.
- `SDK_VERSION` becomes 6, because the module of a library holds `widgets` in place of `contributions`.
- A configuration with an old key fails with a message that names the new key: `wsPort` or `rpcPort` becomes `port`, and `contributions` becomes `widgets`.
- Two flows of run-sc-app start the bridge with `sclang-rpc-bridge dev` in place of the command `bridge`.

## Workflow

- Branch `refactor/port-capabilities-widgets`, from `main`. Implement every step on Opus 5.5 at max effort, with no subagent.
- Each step ends with its checks and one commit. Then report in a few lines and go on. If a check fails in a way that this plan does not foresee, stop and ask.
- Before each compile or build, read `ps` and `memory_pressure -Q`. Time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, read which processes listen on 1420, 1430, 3001, 57131, 57132 and UDP 57120. If a process that this session did not start holds one, stop and ask.
- No reviewer agent at the end. Open the PR, and merge it with `gh pr merge --merge`. Then remove the JS and TS build outputs, unless an app of the user runs.

## Steps

### Step 0: the plan

This file.

### Step 1: `rpcPort` becomes `port`

- In Rust and in TypeScript, the key, its field, its default and its messages. In `resolveSettings`, the local port of the language server becomes `lspPort`.
- The app refuses a stored `wsPort` or `rpcPort`. A plugin refuses `bridge.wsPort` or `bridge.rpcPort`.
- The example plugin, with the reformat of the user, and the dev configuration in `appdir/config/config.json`.
- Checks: `cargo test`, `cargo build`, `npm test` and `npm run build`.

### Step 2: the hardcoded capabilities

- `LSP.sc` loses its capabilities, and keeps the change of the user that splits an `if` into a block. `lsp.start` answers `null`.
- `LspSession` requires `capabilities`. The page passes the six.
- Tests: the unit test of `initialize`, and the sclang tests of `lsp.start` and of the session. A new test sends a change of the whole text.
- Checks: `npm test`, `npm run test:sclang`, `npm run build`, and a flow: completion, hover, no lens, and the context menu as before.

### Step 3: `contributions` becomes `widgets`

- `plugin.ts`: `Widget`, `WidgetConfig`, the fields `widgets`, and `SDK_VERSION` 6.
- `config.ts`, `definition.ts`, the app in `src/plugins/`, the tests, and the example plugin.
- Checks: `npm test`, `npm run build` and the smoke test.

### Step 4: no command `bridge`

- `command.ts` and `cli.ts` lose the command. The two tests of the CLI that ran `bridge` run `dev`.
- Checks: `npm test` and `npm run build`.

### Step 5: docs and the skill

- The docs, `CLAUDE.md`, the READMEs and the skill: `port`, widgets, version 6, the six capabilities with the reasons, and no command `bridge`.
- Lint the edited docs.

## Checks of this plan

- `npm test`, `cargo test`, `npm run test:sclang`, `npm run build` and the smoke test.
- The bridge of `sclang-rpc-bridge dev` with the sclang of the CLI, and the driver with `--real`: completion, hover, signature help, no lens, and the context menu as before.
- The real app: its page starts the language client, the example draws its widget, and completion and hover work through the driver.
- With `bridge.lsp.enabled` false: `/lsp` answers 404, and the page runs without a language client.
