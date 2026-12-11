# Development

You work on the app under `tauri dev`, or on a plugin in a browser. Both use the same ports, so they never run together.

## The app

Run:

```bash
yarn tauri dev
```

```mermaid
flowchart LR
  tauri["yarn tauri dev"] --> devtauri["yarn dev:tauri"]
  devtauri --> packages["yarn build:packages"]
  devtauri --> library["lib --watch of each plugin, into its dist/lib, which a link of appdir/plugins points at"]
  devtauri --> appdev["dev server of the app :1420"]
  tauri --> process["Tauri process"]
  process --> sclang["sclang :57120"]
  process --> bridge["Rust bridge :57131, and GET /plugins/"]
  process --> window["Window, with the page of :1420"]
  library --> bridge
  window -- "loadRemote of the expose of a widget" --> bridge
```

- `yarn dev:tauri` is the `beforeDevCommand` of `src-tauri/tauri.conf.json`. It takes as a plugin each folder of `plugins/` with a `plugin.config.ts`, and links `appdir/plugins/<id>` to the `dist/lib` of each one. It removes the link of a plugin that left `plugins/`, and leaves the other entries of `appdir/plugins`. It builds each library once, before the dev server of the app answers, because the app lists its plugins folder at its start. Then it builds each library again at each change. When the dev server or a watch build exits, it stops the others. A type error in a plugin fails its first build, and `yarn dev:tauri` stops.
- A change of a plugin takes effect at a reload of the window. The reload also starts sclang again, so a change of its classes takes effect too. A change of its `plugin.config.ts`, or a new plugin, needs a new start of `yarn tauri dev`.
- A debug build reads its configuration in `appdir/config/config.json`. [The app](app.md) lists its keys.

## A plugin

1. Install the RPC quark once, with `yarn quark:install`.
2. Start sclang on port 57120 with the include paths of the plugin: `yarn sclang <id>`, which is `sclang-rpc-cli sclang` in `plugins/<id>`. Or start your IDE with a `--include-path` for each of those folders, as an absolute path. VS Code with scide_vscode and the LanguageServer quark is such an IDE.
3. Run `yarn dev:plugin <id>`. It builds the packages, then runs `yarn dev` in `plugins/<id>`, which is `sclang-rpc-cli dev`.
4. Open `http://localhost:3001`. The page shows the plugin alone, with the status of sclang.

```mermaid
flowchart LR
  ide["sclang of the IDE :57120"]
  dev["yarn dev:plugin"] --> cli["sclang-rpc-cli dev"]
  cli --> nodebridge["Node bridge of pluginBridge :57131"]
  cli --> devserver["dev server :3001"]
  devserver -- "the page of the plugin" --> browser["Browser"]
  browser -- "WebSocket" --> nodebridge
  nodebridge -- "UDP" --> ide
```

When sclang starts with the code of `controls`, the class `ControlsSine` boots the server. It puts in `~freq`, `~pan` and `~gate` the control busses that the widgets follow. The methods of the scope of `displays` come from `apis/displays.rpc.scd`. Nothing in `displays` boots the server, so under `yarn sclang displays` its scope stays black until you boot it. `controls` boots the server and plays its sine. To see that sine in the page alone of `displays`, add the folder of `controls`: `yarn --cwd plugins/displays sclang --include-path "$PWD/plugins/controls/sclang"`.

The `bridge.config.json` of a plugin holds the options of its bridge. The plugins take the same ports, so one page alone runs at a time. When the file changes, or when `rsbuild.config.ts` changes, the dev server restarts, with its bridge. The README of `packages/sclang-rpc-cli` describes the commands and both Rsbuild plugins.

`yarn workspace sclang-rpc-bridge dev` runs the bridge alone, on 57131, for sclang at UDP 57120. Its flags `--ws-port` and `--sclang` change both.

## The shared UI

`yarn workspace ui-components dev` serves the demo of `packages/ui-components` on port 3002. It builds the controls and their sheet from the sources, with Tailwind CSS, so a change of a component shows at once.

The app and the plugins take the sheet from the `dist` of the package, because Tailwind CSS compiles it. So the sheet of the app and of the plugins changes only at `yarn build:packages`, which `yarn dev`, `yarn dev:tauri` and `yarn dev:plugin` run first. The README of the package tells how to add a component.

## Ports

| Port  | Protocol        | Who listens                                                                                                                  |
| ----- | --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 57120 | UDP             | sclang: the sclang of the app, or the sclang of the IDE                                                                      |
| 57131 | WebSocket, HTTP | The Rust bridge of the app, or the Node bridge: the bridge of `pluginBridge` under `sclang-rpc-cli dev`, or the bridge alone |
| 1420  | HTTP            | The dev server of the app, the `devUrl` of `src-tauri/tauri.conf.json`                                                       |
| 3001  | HTTP            | The dev server of a plugin alone, under `yarn dev:plugin <id>`                                                               |
| 3002  | HTTP            | The demo of `ui-components`, under `yarn workspace ui-components dev`                                                        |
| 57110 | UDP             | scsynth. When sclang starts, the class `ControlsSine` of `controls` boots it                                                 |

## Tests

Rstest runs the tests of TypeScript. A test file imports `test` from `@rstest/core`, and asserts with `node:assert/strict`.

- `yarn test`: the unit tests. `rstest.config.ts` at the root runs six projects. `sclang-rpc`, `sclang-rpc-bridge`, `sclang-rpc-cli` and `ui-components` take the `rstest.config.ts` of their package. The tests of `ui-components` run in happy-dom. `app` runs the tests of `src/` in happy-dom, with the Rsbuild configuration of the page, through `@rstest/adapter-rsbuild`. `scripts` runs the test of `scripts/plugin-folders.ts` in Node. Then the script builds the packages, and runs the project `unit` of each plugin, whose tests read the packages from `dist`. `scripts/plugins.ts` skips a plugin without a script `test`, such as `template`, with a line that says so.
- `yarn test:sclang`: the tests of `packages/sclang-rpc` that start the real sclang, with `rstest.sclang.config.ts`, 4 files at a time. Then the type check of the messages that they recorded, and the project `sclang` of `controls` and of `displays`.
- `cargo test` in `src-tauri`: the configuration, sclang as a child process, the plugins folder and the Rust bridge.
- The run-sc-app skill in `.claude/skills` drives the page of the app and the page of a plugin alone in headless Chrome. It also drives the real app.

The configuration of the tests has these traps:

- The `rstest.config.ts` of `sclang-rpc-bridge`, of `sclang-rpc-cli` and of `ui-components` put the condition `source` first. Without it, the tests run against the last build: Rstest takes `sclang-rpc` from `dist`, and the copies of audio/ui in `ui-components` import the package itself from there.
- In the environment `node`, Rstest leaves the packages of `node_modules` out of the bundle. In happy-dom, it bundles every package. So a test that runs Rsbuild or Rslib stays in `node`. The test of the built library in `packages/sclang-rpc-cli/test/library.test.ts` makes the page itself: a happy-dom `GlobalWindow` that runs the scripts of the library and loads its sheets, from a virtual server on `dist/lib`.
- When the SDK of Module Federation loads, it decides once that it runs in a page or in Node. In the test process, the build loads it before the page exists, so the runtime takes Node. A runtime plugin of the test, `pageScripts`, then runs the remote entry as a script of the page. The remote entry holds a runtime of its own, which loads the JS and the CSS of each expose. In the app, the runtime of the page also loads those files first, from the list of the manifest. The test does not cover that list.
- happy-dom loads a script without `async` with a synchronous fetch, so no two scripts of the libraries are in flight at once. So the unit tests cannot show two plugins that take each other's chunks. On 2026-12-10, that clash showed in headless Chrome, in the page of the app with two plugins of one package name.
- `@rstest/core` 0.12.6 names happy-dom `^20.8.3` as its peer, and only happy-dom 21.0.4 fixes two high advisories of 20.x. The root, `sclang-rpc-cli` and `displays` depend on happy-dom 21.0.4. Yarn installs no peer, so `@rstest/core` gets that copy, and the install warns about the range.
- The React tests render with `@testing-library/react`. Rstest gives no globals here, so each of these files calls `afterEach(cleanup)`.
- `tsconfig.node.json` compiles a `.test.ts` under `src/`, without `jsx`. So such a test must not reach a `.tsx` module, also through another module. `tsconfig.app.json` compiles a `.test.tsx`, and it can assert with `node:assert/strict` too.

## Builds

- `yarn install` at the root installs the workspaces. `yarn plugins:install` installs each plugin, which has its own `node_modules` and `yarn.lock`. Its flags go to each install, as in `yarn plugins:install --immutable`.
- `yarn build:packages` builds `sclang-rpc`, `sclang-rpc-bridge`, `sclang-rpc-cli` and `ui-components` with Rslib.
- `yarn build` type-checks the packages and builds them. Then it builds each plugin and the app. Each plugin gets its page alone in `dist/frontend`, with `sclang-rpc-cli build`, and its library in `dist/lib`, with `sclang-rpc-cli lib`.
- `yarn tauri build` runs `yarn build`, then builds the release app. The release app has no plugins: a copy of the `dist/lib` of a plugin, as `plugins/<id>` of its configuration directory, installs one.
- New dependencies must be at least 7 days old. `CLAUDE.md` explains how, for Yarn and for Cargo.

### Yarn

Corepack runs the Yarn of the field `packageManager`, 4.19.0, in the root and in each plugin. Its `.yarnrc.yml` keeps `node_modules`, so every tool finds the packages as before. Each plugin is a project of its own: its `yarn.lock` keeps Yarn from taking it for a workspace of the root.

- The workspaces depend on each other with `workspace:*`. The plugins link them with `portal:`, which follows each new build of `dist`. Their `resolutions` send the dependencies of `sclang-rpc-cli` on `sclang-rpc-bridge` and `sclang-rpc` to portals, so no such name reaches the npm registry. A new dependency of a linked package changes the `yarn.lock` of each plugin too: run `yarn plugins:install`, and commit every lockfile.
- Yarn resolves each range to its newest version older than the gate, and does not reuse the version of a pin, as npm did. `resolutions` keep one copy of the packages that must have one: `@rsbuild/core`, `@types/node`, and the `vscode-languageserver-protocol` of `monaco-languageclient`, which talks to `LspSession`.
- The shell of the scripts is the one of Yarn. In it, `$PWD` is the folder of the call, so the scripts use `$PROJECT_CWD`, the folder of the project. It has no `exec`, no `shift` and no `${@:1}`. In it, `$0` is the first argument after the name of the script, as in `dev:plugin` and `sclang`. A script that names an argument gets no other argument at its end.
- Yarn gives `--` to the script as an argument, and npm removed it. So the flags of a script come right after its name, as in `yarn workspace sclang-rpc-bridge dev --ws-port 57132`. After a `--`, the bridge stops with `Unexpected argument '--ws-port'`.
- Yarn runs no `prepare`. When the dependencies change, and at no other install, Yarn runs `postinstall`.
- A script under Yarn runs each binary through Node: the watch build of a plugin shows as `sclang-rpc-cli/bin/sclang-rpc-cli.js lib --watch`, so `pkill -f` patterns name `bin/sclang-rpc-cli.js`.

## Checks

`yarn install` makes `.githooks` the folder of the hooks of git, and `.git-blame-ignore-revs` the list of the commits that `git blame` skips. The hook `pre-commit` runs `yarn check`, which takes about 16 s. `yarn check` runs, in order:

1. `prettier --check .`
2. `rslint`
3. `tsc -b` of the app, `tsc` of the four packages, then `tsc -b` of each plugin after a build of the packages. The plugins read their types in `dist`, as a plugin of another repository does.
4. `yarn check:rust` in `src-tauri`: `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo deny check bans licenses sources` and `cargo machete`.

`yarn audit` runs `yarn npm audit --all --recursive` in the root, then in each plugin, then `cargo deny check advisories`. It stops at the first audit that finds an advisory. So while the root has advisories, the plugins and the crates get no audit. It stays out of `yarn check`, because it needs the network, and its answer changes without a commit.

### Format

- Prettier formats every file that it knows, with its defaults. `.prettierignore` adds the files of SuperCollider, because Prettier parses `.scd` as Markdown and removes the indentation of the code. It also adds the grammar of the editor, which comes from SC IDE.
- Prettier reads the `.gitignore` of the root only. So `.prettierignore` also lists `appdir/`, `src-tauri/gen/` and `src-tauri/target/`.
- The `skills` CLI copies the skills of other repositories into `.claude/skills`, and `skills-lock.json` holds a hash of their files. A format changes those files, so `.prettierignore` lists their folders.
- The shadcn CLI copies the files of the audio/ui registry into `packages/ui-components/src/components/audio-ui`, and those of the shadcn/ui registry into `packages/ui-components/src/components/ui`. `.prettierignore` lists those folders too, so that `shadcn add --diff` compares the files with the registries line by line.
- `claude mcp add` and `shadcn mcp init` rewrite `.mcp.json` in their own format, so `.prettierignore` lists it too.
- `.editorconfig` gives the same rules to the editors: UTF-8, LF, and 2 spaces, or 4 for Rust and SuperCollider.
- rustfmt formats the Rust code, with `style_edition = "2024"`.
- A commit that only formats goes into `.git-blame-ignore-revs`.

### rslint

`rslint.config.ts` at the root lints every TypeScript project, the plugins included: rslint takes the nearest configuration above each file. It starts from the strict presets of typescript-eslint, and from the presets of React, jsx-a11y, unicorn, import and promise. Then it adds about 150 rules. Every rule is an error.

- rslint ignores an unknown rule name without a message. The helper `rules()` types each table of rules, so `tsc -b` refuses a rule or an option with a wrong name.
- These rules are off. `unicorn/no-null`: JSON-RPC needs `null`. `consistent-indexed-object-style`: its fix makes the type `Value` of `protocol.ts` circular. `unicorn/number-literal-case` and `unicorn/empty-brace-spaces`: Prettier formats against them.
- `unicorn/name-replacements` keeps the short names of SuperCollider and of the tools, such as `args`, `msg` and `ref`.
- File names are kebab-case. A file of React components takes the name of its main component, in PascalCase, and `index.tsx` and `main.tsx` keep their names.
- The programs of the command line can print and call `process.exit`. The tests of the bridge can import the codec and the fake sclang of `sclang-rpc`.
- `globalIgnores` leaves out the skills of `skills-lock.json` and the files of the audio/ui and shadcn/ui registries, as `.prettierignore` does. tsc still checks those files.
- A comment `rslint-disable-next-line` names its rule and its reason.

The fixes of three rules change what the code does. So run `--fix` with these three rules off, and fix them by hand:

```bash
yarn rslint --fix --rule 'promise/prefer-catch: off' --rule 'unicorn/prefer-global-this: off' --rule '@typescript-eslint/promise-function-async: off'
```

- `promise/prefer-catch` turns `p.then(ok, fail)` into `p.catch(fail).then(ok)`, so `ok` also runs after a failure that `fail` handled.
- `promise-function-async` writes `async export`. It also makes async a function that returns a `ReactNode`, because a `ReactNode` can be a `Promise`. A class `render` that returns a promise makes React throw, and the page does not render.
- `unicorn/prefer-global-this` writes `globalThis` for a property that TypeScript knows only on `window`.

### TypeScript

- `tsconfig.base.json` holds the strictest options of the compiler, such as `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `verbatimModuleSyntax`. Every project extends it.
- The root and each plugin have a solution `tsconfig.json`. It refers to `tsconfig.app.json` for the page, and to `tsconfig.node.json` for the configuration files, the scripts and the tests. rslint finds the projects through these references. The `tsconfig.app.json` of a plugin also holds `plugin.config.ts`, because it imports the components.
- A relative import names its file with its extension, because Node needs the extension to run TypeScript. The files of the audio/ui and shadcn/ui registries import without extensions, so `ui-components` resolves its modules with `moduleResolution: "bundler"`, as the pages do.
- The client of `sclang-rpc` checks each result and each notification of sclang with the type guards of `src/guards.ts`. So the types of `protocol.ts` hold at runtime. The page checks the list of the plugins, each manifest and the module of each widget in the same way.

### Rust

- `src-tauri/rust-toolchain.toml` pins the version of Rust, with clippy and rustfmt. rustup installs that version at the first cargo command.
- The tables `[lints]` of `Cargo.toml` turn on lints of rustc, and the groups pedantic and nursery of clippy, with lints of its restriction group. The lints are warnings, and `-D warnings` makes them errors in `yarn check`. `clippy.toml` allows `unwrap`, `expect`, `panic`, `print` and `dbg` in tests.
- `redundant_pub_crate` is off: it asks for `pub` where `unreachable_pub` asks for `pub(crate)`.
- `deny.toml` lists the licenses that a crate can have, and refuses yanked crates and the sources other than crates.io. It names each advisory that it ignores, with its reason and its end.
- Install a new cargo tool with `cargo install --locked --version <version>`, at a version that is at least 7 days old.
