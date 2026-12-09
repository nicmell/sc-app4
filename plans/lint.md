# Plan: the strictest lint, format and type checks, for TypeScript and Rust

## Context

On 2026-12-09 the user asked for the best lint setup "in an absolute and general manner", and to ignore the style of the current code, which Claude generated for the most part. `rslint.config.ts` was a generated draft, and the user allowed Claude to rewrite it. The user chose hand-written type guards for the unsafe type assertions. rslint in RustRover waits.

Measured on 2026-12-09, on a scratch copy of `main`:

- The strict `rslint.config.ts`, now in the working tree, reports 1361 errors in 90 files, in 0.4 s and 379 MB. `--fix` resolves 578 of them safely. 668 of the 1361 are in tests.
- The strictest compiler options add 120 type errors: 79 from `noPropertyAccessFromIndexSignature`, 28 from `noUncheckedIndexedAccess` and 11 from `exactOptionalPropertyTypes`.
- 16 code files are in no tsconfig. rslint skips its type-aware rules on them, and tsc checks none of them.
- Prettier 3.10.1 with its defaults reformats 105 of the 140 files that it formats.
- The strict Rust lint set gives 71 findings with Rust 1.98.1. rustfmt with its defaults gives a diff of 582 lines, on 1321 lines of code.
- cargo-deny finds three advisories of serde_json 1.0.154, fixed in 1.0.157, and the yanked pin-project-lite 0.2.18.

The measurements also found these traps:

- rslint ignores an unknown rule name without a message.
- `--fix` breaks tsc through three rules:
  - `promise/prefer-catch` turns `p.then(ok, fail)` into `p.catch(fail).then(ok)`, so `ok` runs after a handled failure.
  - `@typescript-eslint/promise-function-async` writes `async export`.
  - `unicorn/prefer-global-this` writes `globalThis.__SCLANG_RPC__`, which TypeScript does not know.
- The fix of `@typescript-eslint/consistent-indexed-object-style` makes the type `Value` of `protocol.ts` circular (TS2456).
- Without `engines` in `package.json`, the node rules assume an old Node: 67 false errors about `fetch`, `WebSocket` and `node:test`.
- Prettier parses `.scd` files as Markdown, and strips the indentation of the SuperCollider code.
- Prettier writes hex digits in lowercase and an empty block on two lines. `unicorn/number-literal-case` and `unicorn/empty-brace-spaces` want the opposite.
- `unicorn/name-replacements` renames names of SuperCollider, such as `numChannels`, and the `args` of `CallArgs`. `CLAUDE.md` asks the RPC and the example to keep them.

## Decisions

1. One `rslint.config.ts` at the root lints every project, the example included. rslint uses the nearest config above each file.
2. Every lint rule is an error. Rust lints are warnings in `Cargo.toml`, and `-D warnings` makes them errors in the checks.
3. Prettier with its defaults formats every file that it knows, except `*.scd`, `package-lock.json` and the vendored grammar.
4. Every TypeScript file is in a tsconfig, with the strictest compiler options of one shared base.
5. The six Node `.mjs` files become `.ts`, which Node 24 runs. `window.js` stays JavaScript, because `osascript` runs it.
6. File names are kebab-case.
7. Hand-written type guards replace the unsafe type assertions. The client of `sclang-rpc` checks every result and notification from sclang with them.
8. Names that mirror SuperCollider or the tools stay: `num`, `arg`, `args`, `def`, `msg`, `env`, `params`, `props`, `ref` and `dev`.
9. Rust: rustfmt with its defaults, clippy pedantic and nursery plus about 40 restriction lints, a pinned toolchain, and cargo-deny.
10. `npm run check` runs every check, and a pre-commit hook runs it. `npm run audit` checks the advisories apart, because they need the network and change without any commit.

## Design

### rslint (`rslint.config.ts`)

The working tree holds the file, as measured. It gets three changes:

- `import/extensions` with `"ignorePackages"` and `checkTypeImports`: a relative import names its file, as the type stripping of Node needs. 35 errors.
- `unicorn/name-replacements` turns off the replacements of decision 8 with `replacements: { <word>: false }`, in place of its `allowList`. 33 errors, such as `ctx`, `i` and `tempDir`.
- `nodeFiles` takes `.claude/**/*.ts` in place of `.mjs`.

What it holds:

- Presets: `js` recommended, `ts.strictTypeChecked` and `stylisticTypeChecked`, react, react-hooks, jsx-a11y, unicorn, import and promise. The node preset `recommendedModule` applies only to Node files, with their globals.
- About 150 opt-in rules:
  - Bugs: `switch-exhaustiveness-check`, `strict-boolean-expressions`, `no-unsafe-type-assertion`, `jsx-no-leaked-render`, `import/no-cycle`, `import/no-extraneous-dependencies`, `no-promise-executor-return`.
  - Clarity: `explicit-module-boundary-types`, `naming-convention`, `name-replacements`, `complexity` 15, `max-depth` 4, `max-params` 4.
  - Consistency with an autofix: `curly`, `import/order`, top-level type imports.
- Turned off, with the measured reason:
  - `unicorn/no-null`: JSON-RPC needs `null`, and `JSON.stringify` drops a property set to `undefined`.
  - `consistent-indexed-object-style`: its fix breaks `protocol.ts`.
  - `unicorn/number-literal-case` and `unicorn/empty-brace-spaces`: Prettier.
  - From the node preset: `no-extraneous-*` (the import rule covers it), `no-missing-*` (TypeScript resolves imports) and `no-unpublished-*` (the packages are private).
- `strict-void-return` stays off: 68 errors, mostly unsubscribe functions such as `() => set.delete(x)`. `no-misused-promises` already catches its one useful case.
- Test files: the calls of `node:test` are known safe for `no-floating-promises`, and `console` is allowed. Scripts, `.claude` and the CLI of the bridge, `server.ts`, allow `console` too. `node/no-sync` applies to `src/bridge` of `sclang-rpc-bridge` only.
- The helper `rules()` types each rules object, so tsc rejects an unknown rule or option. It caught one wrong option already.
- `--fix` runs with the three breaking rules off: `rslint --fix --rule 'promise/prefer-catch: off' --rule 'unicorn/prefer-global-this: off' --rule '@typescript-eslint/promise-function-async: off'`. Those three get fixed by hand.

### Format

- `prettier` 3.10.1 at the root, as an exact devDependency. `rstack` 0.9.5 pins this version, and 3.10.2 stays younger than 7 days until 2026-12-10.
- No config file, so the defaults apply. Prettier skips what `.gitignore` lists. `.prettierignore` adds `*.scd`, `package-lock.json` and `src/editor/supercollider.tmLanguage.json`.
- `.editorconfig`: UTF-8, LF, a final newline, 2 spaces. `*.rs`, `*.sc` and `*.scd` get 4, as their code has now. Markdown keeps trailing spaces.
- `.git-blame-ignore-revs` lists the commits that only format.

### TypeScript projects

- `tsconfig.base.json` at the root:
  - `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`
  - `allowUnreachableCode: false`, `allowUnusedLabels: false`
  - `verbatimModuleSyntax`, `erasableSyntaxOnly`, `isolatedModules`, `noUncheckedSideEffectImports`, `forceConsistentCasingInFileNames`, `allowImportingTsExtensions`
  - `noEmit`, `skipLibCheck`
- The root:
  - `tsconfig.json` becomes a solution file, with references to `tsconfig.app.json` and `tsconfig.node.json`. rslint's `projectService` follows references, and finds only files named `tsconfig.json`.
  - `tsconfig.app.json` takes `src/` without its tests: the browser libs, bundler resolution, JSX and the `source` condition.
  - `tsconfig.node.json` takes the config files, `scripts/`, the tests of `src/` and `.claude/**/*.ts`. It gets the Node types, `NodeNext`, and the DOM lib, because the tests import modules of the page.
  - `rsbuild.config.ts` sets `source.tsconfigPath` to `tsconfig.app.json`.
- The example gets the same layout:
  - `define.app()` and `define.lib()` set `source.tsconfigPath`, so `pluginTypeCheck` checks the app config.
  - `@types/node` 24.19.4, the version of the packages, becomes a devDependency.
  - A new `check` script runs `tsc -b`.
  - The example extends the root base. `docs/plugins.md` says that a plugin outside the repo copies the base.
- The packages: their `tsconfig.json` extend the base and include `rslib.config.ts`.
- `engines: { "node": ">=24" }` in the four `package.json` files.
- Renames to kebab-case. Imports, `plugin.config.ts` and the docs follow.
  - `src/`: `App.tsx`, `App.css`, `OutputPanel.tsx`, `Shell.tsx`, `editor/CodeEditor.tsx`, `plugins/PluginSlot.tsx`, `sclangEvents.ts`.
  - The example: `App.tsx`, `App.module.css`, `Scope.tsx`, `Scope.module.css`, `Slider.tsx`, `Slider.module.css`, `scopeApi.ts`.
- From `.mjs` to `.ts`: `scripts/dev-tauri`, `scripts/quark`, the three tests of `src/` and `.claude/skills/run-sc-app/driver`. The npm scripts, `SKILL.md`, `TODO.md` and the usage messages follow.

### Type guards

- New `packages/sclang-rpc/src/guards.ts`:
  - `isRecord`.
  - A guard for each type of `protocol.ts`, such as `ObjectRef`, `ObjectDetail`, `Info`, `EvalResult` and `ClassInfo`.
  - `resultGuards`, keyed by method, and `notificationGuards`, keyed by notification.
  - A guard of the LSP message in `lsp.ts`.
- The client:
  - `SclangClient.request` checks the result with the guard of its method. A result that fails rejects with the new code `INVALID_RESPONSE`, -32013. `call` keeps `Json`.
  - `on()` keeps its listeners in a map typed by notification, with no cast.
  - A notification whose params fail their guard reaches no typed listener. The listeners of every notification still get it, as `unknown`.
  - `index.ts` exports `INVALID_RESPONSE`, `isRecord` and `Listeners`, which the bridge, the app and the example use.
- Other guards:
  - `service.ts` narrows with `isRecord` and the protocol guards.
  - The app: `manifest.ts` and `load.ts` check the catalog, the manifest and the default export of a library.
  - The example: `scopeApi.ts` narrows in place of its casts, and `Scope.tsx` gets `isScopeRate`.
  - The bridge: `listeningPort(server)` replaces `server.address() as AddressInfo`.
  - The functions that validate their input at runtime, such as `resolveSettings` and `parseAddress`, take `unknown`. So their tests pass wrong values with no cast.
- Tests:
  - The harness `ok()` types its result by method, through `request`, and `notification()` does the same.
  - Node events go through typed listeners such as `socket.once("message", …)`, not through `events.once`.
  - Each guard gets a unit test, with a valid value and an invalid value for each field.
  - `test:sclang` runs every method against the real sclang, so it checks the guards against real answers.

### Listeners

`unicorn/no-useless-spread` flags the 14 dispatch loops over a copy of a set, such as `for (const listener of [...listeners])`. The copy is needed: without it, a listener that subscribes another one gets it called in the same dispatch, and a listener removed during the dispatch is skipped.

- New `Listeners<T>` in `packages/sclang-rpc/src/listeners.ts`:
  - `add` returns the remove function.
  - `emit` calls a copy, from `Array.from`, which no rule flags.
- The client, the connection, the service, the transport, the bridge, `src/output.ts` and `src/sclang.ts` use it.

### Rust (`src-tauri`)

- `rust-toolchain.toml`: channel 1.100.1, released on 2026-11-25, with clippy and rustfmt, profile minimal. rustup installs it at the first cargo run.
- `rustfmt.toml`: `style_edition = "2024"`.
- `Cargo.toml`:
  - `publish = false` and `rust-version = "1.100"`.
  - `[lints.rust]`, as warnings: `unreachable_pub`, `missing_docs`, `let_underscore_drop`, `unused_qualifications`, `unused_lifetimes`, `elided_lifetimes_in_paths`, `trivial_casts`, `trivial_numeric_casts`, `unit_bindings`, `redundant_lifetimes`, `macro_use_extern_crate` and `meta_variable_misuse`. `non_ascii_idents` is denied.
  - `[lints.clippy]`:
    - `pedantic` and `nursery` at priority -1.
    - Four allowed lints: `redundant_pub_crate` (it contradicts `unreachable_pub`), `missing_const_for_fn`, `option_if_let_else` and `significant_drop_tightening`.
    - These restriction lints: `allow_attributes`, `allow_attributes_without_reason`, `clone_on_ref_ptr`, `dbg_macro`, `empty_drop`, `empty_enum_variants_with_brackets`, `empty_structs_with_brackets`, `exit`, `get_unwrap`, `if_then_some_else_none`, `infinite_loop`, `lossy_float_literal`, `map_err_ignore`, `mem_forget`, `mixed_read_write_in_expression`, `multiple_unsafe_ops_per_block`, `mutex_atomic`, `needless_raw_strings`, `panic_in_result_fn`, `print_stdout`, `rc_buffer`, `rc_mutex`, `redundant_type_annotations`, `rest_pat_in_fully_bound_structs`, `same_name_method`, `str_to_string`, `string_lit_chars_any`, `tests_outside_test_module`, `todo`, `try_err`, `undocumented_unsafe_blocks`, `unimplemented`, `unnecessary_safety_comment`, `unnecessary_safety_doc`, `unneeded_field_pattern`, `unused_result_ok`, `unwrap_used` and `verbose_file_reads`.
    - From the cargo group: `negative_feature_names`, `redundant_feature_names` and `wildcard_dependencies`.
- `clippy.toml`: `allow-unwrap-in-tests`, `allow-expect-in-tests`, `allow-panic-in-tests`, `allow-print-in-tests` and `allow-dbg-in-tests`, plus `avoid-breaking-exported-api = false`.
- `deny.toml`:
  - `[graph] targets`: the two macOS targets.
  - `[advisories] yanked = "deny"`.
  - `[licenses] allow`: 0BSD, Apache-2.0, BSD-2-Clause, BSD-3-Clause, CC0-1.0, MIT, MIT-0, MPL-2.0, Unicode-3.0, Unlicense and Zlib, which are the licenses of the graph today. `private = { ignore = true }`.
  - `[bans]`: `wildcards = "deny"`. `multiple-versions = "allow"`, because Tauri brings several versions of some crates.
  - `[sources]`: unknown registries and git sources denied.
- `Cargo.lock`:
  - After 2026-12-09 at 17:29 CET, the cutoff command of `CLAUDE.md` works again, because pin-project-lite 0.2.19 is then 7 days old. The lock comes again from that command.
  - From 2026-12-14 at 04:08 CET, the same command also takes serde_json 1.0.157. Before that time, `deny.toml` ignores RUSTSEC-2026-0649, -0650 and -0659, with that date as the reason, and a later commit removes the entries.
  - `CLAUDE.md` loses its note "Until 2026-12-09".

### Scripts and the hook

- The root `package.json`:
  - `format`: `prettier --write .`
  - `lint`: `rslint`
  - `check`: `prettier --check .`, `rslint`, `tsc -b`, the `check` of both workspaces and of the example, then `check:rust`.
  - `check:rust` runs in `src-tauri`: `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo deny check bans licenses sources` and `cargo machete`.
  - `audit`: `cargo deny check advisories`, and `npm audit` for the root and the example.
  - `prepare`: `git config core.hooksPath .githooks` and `git config blame.ignoreRevsFile .git-blame-ignore-revs`.
  - `build`: `tsc -b` in place of `tsc`.
- `.githooks/pre-commit` runs `npm run check`. Step 8 times it. Above 20 s, the plan asks the user about `pre-push`.

### Docs

- `docs/development.md` gets a section "Checks", which owns the reasons:
  - the commands and the hook;
  - Prettier and its ignored files;
  - the rule choices and the `--fix` procedure;
  - the tsconfig layout;
  - the guards at the boundary with sclang;
  - the Rust lints, the toolchain pin and cargo-deny;
  - `cargo install --locked --version` for new tools.
- `CLAUDE.md`:
  - The new commands.
  - Where things are: `rslint.config.ts`, the tsconfig layout, `guards.ts`, `listeners.ts`.
  - The Cargo paragraph names the toolchain pin and loses its note.
- `README.md`: rustup installs the pinned Rust.
- `packages/sclang-rpc/README.md`: the code -32013, and the check of the results.
- `docs/app.md`, `docs/plugins.md`, `.claude/skills/run-sc-app/SKILL.md`, `app.sh` and `TODO.md`: the new file names.

## Steps

Before each build, test or lint run, check `ps` and `memory_pressure -Q`, time the run with `/usr/bin/time -l`, and keep the numbers in project memory. From step 2 on, each step runs `npm run format` before its commit, which ends the step.

1. **Branch and tools.**
   - Make the branch `refactor/lint` from `main`. The staged `rslint.config.ts` comes along. Copy this plan to `plans/lint.md`.
   - Add `@rslint/core` 0.10.1 and `prettier` 3.10.1 to the root, and `@types/node` 24.19.4 to the example. Add `engines`, `.editorconfig`, `.prettierignore`, and the scripts `lint` and `format`.
   - Make the three changes of the rslint section.
   - Check that the count matches the measurement, and that a misspelled rule fails tsc.
2. **Format.** Run `prettier --write .`, in a commit with nothing else, then record its hash in `.git-blame-ignore-revs`. Check `npm test` and `npm run build`.
3. **Layout.**
   - Make the tsconfig layout, rename the files, and convert the `.mjs` files.
   - Fix the type errors of the 16 files that tsc now checks, with the current compiler options.
   - Check that `tsc -b` accepts solution files with `noEmit`. If it needs `composite`, use it with `tsBuildInfoFile` under `node_modules/.tmp`.
   - Check that rslint reports a type-aware rule in `src/`, in `plugins/example/src` and in a test, which shows that `projectService` follows the references.
   - Check that `pluginTypeCheck` reads `source.tsconfigPath`, and that git keeps the case-only renames on a case-insensitive disk.
   - Run `npm test`, `npm run build`, `npm run test:sclang` and the run-sc-app smoke.
4. **Compiler options.** Move the options to `tsconfig.base.json` with the strictest ones, and fix the type errors. Run tsc everywhere and `npm test`.
5. **Autofix.**
   - Run `rslint --fix` with the three rules off, then `prettier --write .`.
   - Read the diff. Remove the two imports that the fix leaves unused.
   - Run tsc and `npm test`.
6. **Guards and listeners.**
   - Write `guards.ts`, `listeners.ts` and their tests, then the client, the service, `lsp.ts`, the app, the example, the bridge and the test harness.
   - Run `npm test`, `npm run test:sclang` and `npm run build`.
7. **The other lint errors, one commit per area:** `sclang-rpc`, `sclang-rpc-bridge`, the app, the example, then `scripts/` and `.claude/`. After each area, run its tests, and the run-sc-app smoke after the app.
8. **Rust.**
   - Add the toolchain, `rustfmt.toml` and `cargo fmt`, in a commit with nothing else, whose hash goes to `.git-blame-ignore-revs`.
   - Add `clippy.toml`, the lints of `Cargo.toml` and `deny.toml`.
   - Run `cargo clippy --fix --all-targets`, then fix the rest by hand.
   - Regenerate the lock and edit `CLAUDE.md`.
   - Run `cargo test` and `check:rust`.
9. **The gate.**
   - Add `check`, `audit`, `prepare` and the hook. Time `npm run check`.
   - Write the docs.
   - Run the verification below. Then a PR.

## Verification

- `npm run check` passes:
  - Prettier, with nothing to format;
  - rslint, with 0 errors;
  - `tsc -b` of the root and of the example, and the checks of the packages;
  - `cargo fmt --check`, clippy with `-D warnings`, cargo-deny and cargo-machete.
- `npm run audit` passes, or lists only the ignored serde_json advisories before 2026-12-14.
- A commit with a lint error fails in the hook. A misspelled rule in `rslint.config.ts` fails tsc.
- `npm test` passes, with the new tests of the guards and of `Listeners`:
  - a result that fails its guard rejects with -32013;
  - a notification with bad params reaches no typed listener;
  - a listener that removes itself during a dispatch does not skip the next one.
- `npm run test:sclang` passes, and leaves no sclang or scsynth.
- `cargo test` passes.
- `npm run build` passes.
- run-sc-app smoke: 20 of 21, as on `main`, because of the known failure in `TODO.md`.
- run-sc-app in the page of the app, with the real sclang started by `npm run sclang` and the fixture: the editor, the slider and the scope work.
- The real app with `app.sh`. It takes the focus of the desktop, so ask the user first. The loader, the editor, the output of sclang, the slider and the scope.

## Done

Measured on 2026-12-09, on this branch:

- `npm run check` passes in 7.2 s: Prettier, rslint with 0 errors in 95 files, the type checks of every project, rustfmt, clippy with `-D warnings`, cargo-deny without the advisories, and cargo-machete. The pre-commit hook refuses a commit with a lint error, and a misspelled rule in `rslint.config.ts` fails `tsc -b` with TS2353.
- `npm test` passes 118 tests: 52 of `sclang-rpc`, 37 of `sclang-rpc-bridge`, 20 of the app and 9 of the example. `npm run test:sclang` passes 42 and 12 tests in 51 s, and leaves no sclang or scsynth. `npm run build` passes.
- `cargo test` passes its 32 tests, 12 runs of 12, after the fix of the race below.
- run-sc-app smoke: 20 of 21, with the known failure.
- The page of the app, with the real sclang and the fixture: the slider goes from 440 Hz to 220 Hz after `~freq.set(220)`, and the scope lights 22 rows of 200.
- The real app: the editor, the output of sclang, the slider at 440 Hz and the scope of both channels. Cmd+Enter on `1 + 2` prints `-> 3`. The close button ends the app in 3 s, and sclang with it.
- `npm run audit` fails only on the yanked `pin-project-lite` 0.2.18.

What changed against the text above:

- The fix of `promise-function-async` made `WidgetBoundary.render` async, because a `ReactNode` can be a `Promise` in React 19. React then threw in `trackUsedThenable`, and the page did not render. Only the smoke showed it. `render` returns its children again, and `docs/development.md` names the trap.
- `errorMessage` of `sclang-rpc` turns a thrown value into text, in place of seven copies in the packages and the app.
- `checkPlugin` takes the default export of `plugin.config.ts` as `unknown`, and parses it once into a `PluginConfig`.
- `node/no-process-exit` is off for the programs of the command line, and `import/no-relative-packages` for the tests of the bridge.
- The tests of `sclang.rs` failed 2 or 3 runs in 12, also on `main`. Until its exec, the child that `start` forks holds a copy of each socket of the process, so the socket of the `free_port()` of another test kept its port busy. `start_on_free_port` now chooses the port and spawns under one lock.
- `lock()` recovers a poisoned mutex, the one policy of the crate under `unwrap_used`. The Rust tests take their temporary folders from `TempDir`, which removes them also after a failure.
- The new `Cargo.lock` is left out of this branch, with the note of `CLAUDE.md` about pin-project-lite. The command of `CLAUDE.md` makes it after 17:29 CET on 2026-12-09. From 2026-12-14 at 04:08 CET, it also takes serde_json 1.0.157, and `deny.toml` can drop its three ignored advisories.
