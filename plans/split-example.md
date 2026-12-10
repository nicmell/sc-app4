# Plan: the plugins controls, displays and template

## Context

On 2026-12-10 the user asked to split the example plugin in two: `controls`, with the fader, the knob and the rocker switch, and `displays`, with the scope. The user also asked for a third plugin, `template`: an empty plugin, from which each new plugin starts.

The user approved my proposals on 2026-12-10:

- `~freq`, `~pan` and `~gate` keep their names: no other plugin uses an environment variable, and the user types them in the editor. Every other name in sclang starts with the id of its plugin.
- Each plugin keeps its own copy of the code that two plugins need, like two plugins of different repositories. Nothing moves into the packages.
- `yarn dev:tauri` removes the link of a plugin that left `plugins/`.
- `yarn dev:plugin` takes the id of a plugin. I chose an argument over one script per plugin, because the template makes new plugins.

Measured on 2026-12-10, on `main` at 5c652da:

- In a script of Yarn 4.19.0, `$0` is the first argument after the name of the script. A script that names an argument gets no other argument at its end. Without the argument, it stops with `Unbound argument #0`. The shell of Yarn has no `shift` and no `${@:1}`.
- When `rstest run` finds no test file, it exits with 1.
- `includePaths` of `plugin.config.ts` is optional. `sclang-rpc-cli lib` refuses a plugin without widgets: "widgets holds no widget, and a library needs one".
- The library keys its chunks with `__sc_app_plugin_<id>`, through `output.uniqueName`. So two plugins with one package name do not clash. My proposal in chat said the opposite, and that part was wrong. The plugins get package names of their own anyway, for clarity.
- Three tests of `test/scope.test.ts` measure the sine through `example.scope`. The other ten test the scope, and need the server that the class `Example` boots.
- The driver of run-sc-app takes the ids of the catalog for its check of the classes, so it works with several plugins.

The app, `src-tauri`, the packages and the contract do not change. `SDK_VERSION` stays 11. The tests of the packages, of the app and of `src-tauri` that use `example` as a name in their fixtures keep it: no plugin reads them.

## The plugins after this branch

Each plugin is a project of its own, as the example is now. It holds `package.json`, `yarn.lock`, `.yarnrc.yml`, `bridge.config.json`, the configuration files and `index.html`. Its page alone is in `src/index.tsx`, `src/App.tsx`, `src/App.module.css`, `src/global.css` and `src/env.d.ts`. Each `App.tsx` makes the connection, and shows the widgets of its plugin and the status bar. The app sorts the plugins by id, so the panel shows Freq, Pan, Gate, Scope, then the widget of the template.

### controls

`git mv plugins/example plugins/controls`, then the files of the scope move to `plugins/displays`, so that git follows each file.

- `package.json`: the name `sc-app-controls`. happy-dom and Testing Library leave its devDependencies, because only the test of the scope used them. The project `unit` of `rstest.config.ts` runs in Node.
- `plugin.config.ts`: the id `controls`, the include path `sclang`, and the widgets `controls.freq`, `controls.pan` and `controls.gate`.
- `src/`: `Freq.tsx`, `Pan.tsx`, `Gate.tsx`, `Control.module.css`, `control-bus.ts` and `scale.ts`. `oncePerFrame` leaves `scale.ts` for `once-per-frame.ts`, the file that `displays` copies.
- The notes of the widgets name the sine, not the example: `~freq sets the frequency of the sine`, `~pan places the sine between the speakers`, `~gate opens and closes the sine`.
- `sclang/classes/ControlsSine.sc`: the class `Example`, renamed, with the SynthDef `controlsSine`. When sclang starts, it boots the server, puts the busses in `~freq`, `~pan` and `~gate`, and plays the sine.
- `test/`: `harness.ts`, `fixtures/ControlsTestServer.sc` (the class `ExampleTestServer`, renamed, with the server `controlsTest`), and `synth.test.ts` with the three tests of the synth.

### displays

- `package.json`: the name `sc-app-displays`, with the dependencies of the example.
- `plugin.config.ts`: the id `displays`, the include path `sclang`, and the widget `displays.scope`.
- `src/`: `Scope.tsx`, `Scope.module.css`, `scope-api.ts`, `stethoscope.ts`, and a copy of `once-per-frame.ts`. Their tests move with them.
- `sclang/classes/DisplaysScope.sc`: the class `ExampleScope`, renamed. Its SynthDefs become `displaysScope<bufnum>`, the path of its replies `/displays/scope/<id>`, and its OSC message `/displays/scope`.
- `sclang/apis/displays.rpc.scd`: the methods `displays.scope` and `displays.unscope`.
- `test/`: a copy of `harness.ts`, `fixtures/DisplaysTestServer.sc` with the server `displaysTest`, and `scope.test.ts` with the ten tests of the scope.
- Nothing in `displays` boots the server: its `test/harness.ts` boots it for the tests. Its page alone shows a silent bus until the user boots the server and plays something. A sclang with the include path of `controls` too plays the sine.

### template

The smallest plugin that `sclang-rpc-cli` builds and the app loads. A new plugin starts as a copy of it.

- `package.json`: the name `sc-app-template`, and the scripts `dev`, `build`, `lib`, `check` and `sclang`. Its devDependencies hold what the page alone and the library need: no Rstest, no Testing Library and no happy-dom.
- `plugin.config.ts`: the id `template`, no `includePaths`, and one widget, `template.widget`, because a library needs one.
- `src/Widget.tsx` and `src/Widget.module.css`: a paragraph that says to copy the folder to start a plugin. The widget reads nothing from sclang, so it has no test.
- No `sclang/`, no `test/` and no `rstest.config.ts`. "Write a plugin" in `docs/plugins.md` says what to take from `controls` and `displays` for sclang code and for tests.

## The scripts after this branch

The root finds the plugins: a plugin is a folder of `plugins/` that holds a `plugin.config.ts`. So a plugin copied from the template needs no change at the root.

- `scripts/plugin-folders.ts`, new: `pluginFolders`, the names of those folders in order, and `linkPlugins`, which points `SC_APP_DIR/plugins/<name>` at the `dist/lib` of each plugin. `linkPlugins` keeps the rules of `linkLibrary` of `scripts/dev-tauri.ts` for each plugin, but throws where `linkLibrary` exits. It also removes a link to the `dist/lib` of a folder of `plugins/` without a plugin, such as `plugins/example` after this branch. It leaves every other entry.
- `scripts/plugins.ts`, new: `node scripts/plugins.ts <args>` runs `yarn <args>` in each plugin, and stops at the first that fails. `run <script>` skips a plugin without that script, with a line that says so, as `yarn workspaces foreach` does.
- `scripts/dev-tauri.ts`: `linkPlugins`, then one `lib` of each plugin before the dev server, then one `lib --watch` of each plugin next to the dev server.
- `package.json` of the root:
  - `build`, `check`, `test` and `test:sclang` run `node scripts/plugins.ts run <script>` where they ran the script of the example.
  - `audit` runs `node scripts/plugins.ts npm audit --all --recursive`.
  - `dev:plugin` becomes `yarn build:packages && yarn --cwd plugins/$0 dev`, and `sclang` becomes `yarn --cwd plugins/$0 sclang`: `yarn dev:plugin controls`, `yarn sclang controls`.
  - `plugins:install`, new: `node scripts/plugins.ts install`. `yarn plugins:install --immutable` passes the flag on.
- `rstest.config.ts` of the root: a project `scripts`, in Node, for the test of `plugin-folders.ts`.
- `rslint.config.ts`: `plugins/*/src/**` among the files of the browser.

## Tests

Each new or moved test names its bug.

- `scripts/plugin-folders.test.ts`, new: "linkPlugins links each plugin, removes the link of a plugin that left plugins/, and keeps the folders and links that it did not make". Bugs: the app loads the old example next to the new plugins, and two synths take `~freq`. Or the clean-up removes a plugin that the user copied into the folder.
- `plugins/controls/test/synth.test.ts`: the three tests of the synth, which measured the sine with the scope. Now a probe synth at the tail reads busses 0 and 1. It writes the frequency of the left channel and the level of each channel to a control bus, with `ZeroCrossing` and `Amplitude`. The test reads that bus with `getSynchronous`. The limits of the old tests stay. Bugs, as before: the sine does not follow `~freq`, `~gate` at 0 does not silence it, `~pan` at -1 does not empty the right channel. Each test fails once on its bug: I remove the map of its bus from the synth, run the test, and put the map back.
- `plugins/displays/test/scope.test.ts`: the ten other tests, with `displays.scope`. Bugs as before.
- The unit tests move with their code. `once-per-frame.test.ts` goes to both plugins, with the two copies of `oncePerFrame`.
- The template has no test, because its widget has no behavior.

## Docs

- `docs/plugins.md`: `plugin.config.ts` shows the template. "Names in sclang": `controls` keeps `~freq`, `~pan` and `~gate`. "Write a plugin" starts from the template: copy its tracked files, change the id, the name of the package, the title of `index.html` and the widget, then `yarn plugins:install`. Sclang code and tests come from `controls` and `displays`. The sections of the example become a section for `controls` and one for `displays`.
- `docs/development.md`: `yarn tauri dev` with every plugin, `yarn dev:plugin <id>`, `yarn sclang <id>`, the ports, the installs, the tests, the builds and the audit.
- `CLAUDE.md`, `README.md`, `docs/architecture.md`, `docs/app.md`, `docs/rpc.md`, `quarks/RPC/README.md`, `packages/sclang-rpc-cli/README.md` and `packages/ui-components/README.md`, where they name the example.
- `.claude/skills/run-sc-app/SKILL.md` and the comment of `app.sh`. The flows install and build every plugin, and link each library. They start sclang with `yarn --cwd plugins/controls sclang`, with the include paths of `displays` and of the fixtures of `controls`. The texts that the flows read change too. Only one test server goes into a flow.
- `plans/roadmap.md`: decision 14, and a section for this branch.

## Costs

- Copies: the page alone with its status bar in three plugins, next to `src/Shell.tsx` of the app. `harness.ts`, the test server and `oncePerFrame` in two. Each plugin from the template adds one more page alone. If a fourth plugin comes, the page alone and `harness.ts` can move into the packages.
- `yarn tauri dev` runs three watch builds instead of one. Step 4 measures their memory.
- The root `yarn test` skips a plugin without a `test` script, such as the template, and a plugin copied from it, with a line for each.
- `yarn sclang <id>` and `yarn dev:plugin <id>` drop any argument after the id, as Yarn does. With more arguments, run `yarn --cwd plugins/<id> sclang <args>`.
- After the merge, each checkout keeps the ignored files of `plugins/example`: `dist`, `node_modules` and `.yarn`. `yarn dev:tauri` removes the link in `appdir`, and `rm -rf plugins/example` removes the rest.

## Workflow

- Branch `refactor/split-example` from `main`, in the worktree `<scratchpad>/split-example`, because other sessions work in the main checkout. The worktree is ready: its installs and `yarn build:packages` pass. I commit at the end of each step, because the scratchpad can be emptied overnight.
- I implement each step myself, on Opus 5.5 at max effort. Each step ends with its checks and one commit, which the hook checks with `yarn check`, with `CARGO_TARGET_DIR` on the target of the main checkout. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- A test comes before its code.
- Before each build, test run or cargo run, I read `ps` and `memory_pressure -Q`. I time it with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow with real ports, I read which processes listen on 1420, 1430, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask. I bring the window of the app to the front only after I ask you.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push and open the PR against `main`, and I stop: you merge it.

## Step 0: the plans

- This plan, as `plans/split-example.md`.
- `plans/roadmap.md`, as above.

## Step 1: the scripts for several plugins

With `plugins/example` alone, the behavior does not change.

- The test of `plugin-folders.ts` comes first, and fails.
- `scripts/plugin-folders.ts`, `scripts/plugins.ts`, `scripts/dev-tauri.ts`, the scripts of the root, `rstest.config.ts` and `rslint.config.ts`.

Checks: `yarn test`, `yarn build`, `yarn dev:plugin example` starts the page alone, and the hook.

## Step 2: controls and displays

- The moves, the renames and the copies, as above. The three tests of the synth come first, and fail once on their bugs.
- `yarn --cwd plugins/controls install` and `yarn --cwd plugins/displays install` update the lockfiles of the example: a new name for the root entry, and fewer packages in `controls`. No package is new.

Checks: `yarn test`, `yarn test:sclang`, and `lib` of each plugin: the manifest of `controls` names three widgets and `sclang`, the manifest of `displays` one widget and `sclang`.

## Step 3: the template

Checks: `yarn --cwd plugins/template check`, `build` and `lib`, whose manifest names one widget and no include path. `yarn test` prints that it skips the template.

## Step 4: the app with the real sclang

- `yarn build` at the root.
- The flows of run-sc-app with the real sclang: the smoke test with a plugins folder of the three libraries, and "Plugins in the page of the app". The five widgets render, the scope draws the sine, and the fader changes it.
- The page alone of each plugin, with `yarn dev:plugin <id>` and `yarn sclang <id>`.
- The real app under `yarn tauri dev`, after I add a link `appdir/plugins/example` to `plugins/example/dist/lib`: the link goes, and the panel shows the five widgets. I measure the memory of the three watch builds.

## Step 5: the docs

The docs above. Then `yarn check`.

## Step 6: review and PR

- `nick-rules:reviewer` reviews the branch, code and comments. The fixes take one commit.
- I push, open the PR against `main`, and stop for your merge.

## Verification, in short

- Unit tests: `yarn test` at the root, with the test of the scripts and the unit tests of `controls` and `displays`.
- sclang tests: `yarn test:sclang`, with the three tests of the synth in `controls` and the ten tests of the scope in `displays`.
- Builds: `yarn build` at the root, with the page alone and the library of each plugin.
- Behavior: the flows of run-sc-app and the real app show the widgets of the three plugins. The scope draws the sine, the fader changes it, and no link of the example stays in `appdir/plugins`.

## Done

Measured on 2026-12-10, on this branch:

- `yarn test` passes 108 tests at the root, then 3 in `controls` and 9 in `displays`, and skips `template` with a line. `yarn test:sclang` passes 38 tests of `sclang-rpc`, 3 in `controls` and 10 in `displays`. `yarn build` passes, with the three plugins.
- The test of `linkPlugins` failed before its module existed. It also fails once on each side of the clean-up: when every link goes, and when no link goes.
- Each of the three tests of the sine fails once without the map of its bus. The probe reads 440.0003 Hz, and a peak of 0.0707 in each channel.
- The manifest of `controls` names three widgets and `sclang`, and the manifest of `displays` one widget and `sclang`. The manifest of `template` names one widget and no include path.
- The smoke test passes its 27 checks with a plugins folder of the three libraries. The flow "Plugins in the page of the app" with the real sclang shows the five widgets. After `~freq.set(220)` in the editor, the fader shows 220 Hz, and the scope draws on 18 rows of 212.
- The page alone of each plugin shows its widgets and the status of sclang. The fader of `controls` follows `~freq`, and the scope of `displays` draws the sine of `controls`.
- The real app under `yarn tauri dev` removed the link `appdir/plugins/example` to an old library. Its catalog lists `controls`, `displays` and `template`, and sclang gets the include paths of `controls` and `displays`. The three watch builds hold 133 to 147 MB each, as `top` counts them.

What changed against the text above:

- The probe reads the levels with `Peak`, reset after the 200 ms of settling, and not with `Amplitude`. `Amplitude.kr`, with its release of 10 ms, followed the sine between its peaks, and read 0.036 for a peak of 0.07.
- By the rule of the names in sclang, `~synth` became `~controlsSine`. The class of `harness.ts` became `Sclang` in both copies.
- `docs/plugins.md` shows the `plugin.config.ts` of `controls`, not of the template: its include path and its widgets fit the text that follows.
- sclang does not find a relative `--include-path`, and `API.load` of the RPC quark then loads no `apis/*.rpc.scd` file. The README of `sclang-rpc-cli` gave a relative path as an example, and a flow of run-sc-app used relative paths. Both now use absolute paths.
- The test server of the fixtures is not silent on the machine of the user. Its `startup.scd` sets two outputs on `s` after the class of the fixtures, and JACK connects them to the speakers. So the tests and the flows of this branch played the sine aloud. `docs/plugins.md` and run-sc-app now warn about it. A fix of the fixture waits for the user.
