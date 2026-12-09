# Plan: ui-components, the shared UI of the app and the plugins

## Context

On 2026-12-09 the user asked for a new workspace, `packages/ui-components`: the base of the UI that the app and the plugins share, with a small demo page in its `example/` folder. The library builds on audio/ui (https://www.audio-ui.dev) and shadcn/ui, and takes the look of audio/ui. Its first components are `Knob`, `Fader` and `RockerSwitch`, wrappers of the audio/ui components. The example plugin uses them: a fader for the frequency of its synth, a new knob widget for the pan, and a rocker switch as the gate. The library has a light and a dark variant, from the color scheme of the browser or of the app.

In the customizer of audio/ui, the user chose the base library `@base-ui/react`, the skin Digital and the accent Sky. The icons come from Phosphor (`@phosphor-icons/react`), and the rest keeps the defaults.

The user accepted these decisions on 2026-12-09:

1. `ui-components` is a shared module of the page of the app, like React and `sclang-rpc/react`. `SDK_VERSION` becomes 7.
2. The app stays dark in this branch, and forces the dark variant. A light app waits for a later branch.
3. The 7-day rule does not hold for this branch. Only `@ui-sdk/core` and `@ui-sdk/react` 0.1.0-beta.24 need the exception: every other package keeps the gate.
4. The example gets three widgets with one control each. The gate starts open, so the sine plays at the start as now. The new buses are `~pan` and `~gate`, next to `~freq`.
5. The files that the shadcn CLI copies from audio/ui stay out of rslint and Prettier. tsc checks them.
6. The package is `ui-components`, and the demo lives inside it.
7. `.mcp.json` stops fetching the newest shadcn.

Measured or read on 2026-12-09:

- "Digital" is the default skin of the customizer, and means no skin class. The registry holds two skins, `skin-hardware` and `skin-neu`.
- "Sky" is the shadcn theme `sky`. It sets `--primary`, and audio/ui takes `--audio-accent` from `--primary`.
- The preset is base `base`, style `nova`, theme `sky`, icons `phosphor`, and the customizer defaults: base color and chart color `neutral`, font `geist`, heading font `geist-mono`, radius `default`, menu accent `subtle`, menu color `default`.
- With style `base-nova`, the rocker switch imports `@base-ui/react/switch`. The knob and the fader import the UI SDK kernel, `@ui-sdk/core` and `@ui-sdk/react` 0.1.0-beta.24, which the registry pins for every base. The three controls draw no icon.
- The audio/ui `Fader` has no `scale` option. Only the `Knob` takes `scale="log"`.
- With the types of beta.23, the copied files of the three items pass `strict` with 0 errors. Under `tsconfig.base.json`, with the `lib` of the app, they give 14 errors, all from `exactOptionalPropertyTypes`.
- The copied files import `@/lib/utils` and `@/components/audio-ui/<name>/react`. The `tsc -b` of the app compiles the sources of the workspaces, through the condition `source`, with the `paths` of the app.
- Tailwind's preflight sets `border: 0 solid` on every element, and a transparent background on every input, select and button. The base layer of shadcn paints `body`.
- `@rsbuild/plugin-tailwindcss` has no option to limit the CSS files that it transforms.
- The driver of run-sc-app checks that every class inside a `[data-plugin]` element starts with the id of its plugin.
- `YARN_NPM_MINIMAL_AGE_GATE=0` sets `npmMinimalAgeGate` to 0 for one command.

## Implemented

Implemented on 2026-12-09, on the branch `feat/ui-components`. What changed against the text below:

- `shadcn apply` refused the package: `We could not detect a supported framework`. So the preset came from `init` in a scratch Vite project, as planned for that case.
- The preset of shadcn 4.23.1 gives `lib/utils.ts` from `cn`, a package of shadcn, in place of `clsx` and `tailwind-merge`. The rule `unicorn/name-replacements` of rslint refuses that name. So the file is `lib/utilities.ts`, and the alias `utils` of `components.json` names `ui-components/lib/utilities`.
- Rslib emits no CSS for its default target, `node`, so `rslib.config.ts` sets `target: "web"`. Rslib also rewrites the imports of `ui-components/...` into relative paths in `dist`.
- The types of `dist` need `PartProps` of `fader/core.ts`, so the copy exports it. Of the 14 fixes, those of the two cores went to `commit`, not `report`.
- The label test caught a bug of the adapters. They give their input `aria-label`, and put `aria-labelledby` on the thumb. So the wrappers name a control with `aria-label`, and the printed label is `aria-hidden`.
- A horizontal fader shows its readout above the thumb, centered on it. So its field leaves room above it and at both ends.
- The kernel of UI SDK warns about `value` and `defaultValue` together. So the pan knob has no `defaultValue`: a knob resets to the middle of its travel.
- The example needs no entry in `resolutions` for `ui-components`, because no package of its own depends on it.
- Rslib rejects any failed build with `Rspack build failed.`. So the test of `pluginLibrary` reads the errors from the stats, with a plugin that `onAfterBuild` runs.
- The driver waits for the demo as for the page of a plugin alone, through its `[data-slot]` elements.
- The smoke check `status bar shows a gone sclang` fails on `main` too, at 91a6478, so it stays out of this branch.
- `src-tauri/src/plugins.rs` holds a copy of `SDK_VERSION`, which `cargo test` compares with the contract. The checks of this plan left out `cargo test`, and the real app showed the bug: the app gave sclang no include path for a manifest of version 7. The copy is 7 now.
- The review of PR #51 found that the preflight of the sheet changes the window, against the text below. It took the bullets and the heading sizes of the hovers of Monaco. It also changed the line height, the tab size and the box of the output panel. `App.css` undoes it, as `docs/app.md` says. A check of the smoke test of run-sc-app holds the values, which match those of `main`.
- The review found a gap in the guard of `pluginLibrary`: a CSS Module that imports the sheet. css-loader gives the guard the path of the file, after its loaders. The guard now refuses any file in the folder of the package. Its tests give the fixture a package `ui-components`, so a missing guard fails them without a check of the message.
- `package.json` exports `./hooks/*`, and `test/aliases.test.ts` checks an export for each alias of `components.json`.

## Design

### The package

`packages/ui-components` is a workspace of the root, with the layout of `sclang-rpc`:

- `package.json`:
  - `exports`: `.` is `src/index.ts`, with `source`, `types` and `default` as in `sclang-rpc`. `./lib/*` and `./components/*` are the targets of the shadcn aliases, with the same conditions. `./styles.css` is `dist/styles.css`, the compiled sheet, with no `source` condition. `./fonts.css` is `src/fonts.css`.
  - dependencies: `@base-ui/react`, `@ui-sdk/core`, `@ui-sdk/react`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@phosphor-icons/react`, `@fontsource-variable/geist` and `@fontsource-variable/geist-mono`. Peers: `react` and `react-dom` 19.
  - devDependencies: `shadcn` (the CLI and `shadcn/tailwind.css`), `tailwindcss`, `@rsbuild/plugin-tailwindcss`, `tw-animate-css`, Rslib, Rsbuild, `@rsbuild/plugin-react`, Rstest, happy-dom, Testing Library, React and TypeScript.
  - scripts: `build` (`rslib build`), `dev` (the demo), `check` (`tsc -p .`), `test` and `shadcn`.
- `components.json`: style `base-nova`, `iconLibrary` `phosphor`, `tailwind.css` `src/styles.css`. The aliases follow the shadcn monorepo layout: `ui-components/components`, `ui-components/components/ui`, `ui-components/lib`, `ui-components/lib/utils` and `ui-components/hooks`. So a copied file imports the package by its own name, which the app, the example and the package resolve in the same way.
- `tsconfig.json`: extends `tsconfig.base.json`, with `moduleResolution: "bundler"`, because the copied files import without extensions. It sets `customConditions: ["source"]`, maps `ui-components/*` to `./src/*` for the CLI, and includes `src`, `test`, `example` and the configuration files. `tsconfig.build.json` gives the types of `dist`.
- `rslib.config.ts`: bundleless ESM with types, as in `sclang-rpc`, with `pluginReact` and `pluginTailwindcss`. It compiles `src/styles.css` into `dist/styles.css`, and leaves out `src/fonts.css` and the tests.
- `rsbuild.config.ts`: the demo, with `pluginReact` and `pluginTailwindcss`, on port 3002.
- `rstest.config.ts`: happy-dom, `pluginReact`, and the condition `source` first, as in `sclang-rpc-bridge`.
- `README.md`: what the package holds, the theme, the demo, and how to add a component with the CLI.

### Setup with the CLI

1. Write `components.json` by hand, and `src/styles.css` with `@import "tailwindcss"`.
2. Run `yarn workspace ui-components shadcn apply --preset "https://ui.shadcn.com/init?base=base&style=nova&baseColor=neutral&theme=sky&chartColor=neutral&iconLibrary=phosphor&font=geist&fontHeading=geist-mono&radius=default&menuAccent=subtle&menuColor=default"`. Then `shadcn info --json` and `shadcn preset resolve --json` must show base `base`, style `base-nova`, icons `phosphor` and theme `sky`. If `apply` refuses the package, run `init` with the same preset in a scratch Vite project, and copy its sheet into `src/styles.css`.
3. Run `YARN_NPM_MINIMAL_AGE_GATE=0 yarn workspace ui-components shadcn add @audio-ui/rocker-switch @audio-ui/knob @audio-ui/fader`. The files land in `src/components/audio-ui/`.
4. Fix the 14 errors of `exactOptionalPropertyTypes` in those files. Each fix passes an optional prop only with a value. `shadcn add --diff` shows the fixes at a later update.

### The theme

`src/styles.css` holds:

- `@import "tailwindcss" source(none)` and `@source` on the `.ts` and `.tsx` files of `src`, so every build scans the same files. Then the imports of the preset: `tw-animate-css` and `shadcn/tailwind.css`.
- The variant `dark` for the selector and for the media query:

  ```css
  @custom-variant dark {
    &:where(.dark, .dark *) {
      @slot;
    }
    @media (prefers-color-scheme: dark) {
      &:where(:root:not(.light), :root:not(.light) *) {
        @slot;
      }
    }
  }
  ```

- The tokens, once: `:root { <light tokens>; color-scheme: light; @variant dark { <dark tokens>; color-scheme: dark; } }`, from the `:root` and `.dark` blocks of the preset.
- The base layer of the preset without its `body` rule. Each page alone paints its own body. The fonts go to `src/fonts.css`, which only the pages alone import.

So the library follows `prefers-color-scheme`, and a page forces a scheme with `class="dark"` or `class="light"` on `<html>`, without a script.

### The components

- `src/Knob.tsx`, `src/Fader.tsx` and `src/RockerSwitch.tsx` each render their audio/ui component and a printed label under it: uppercase, tracked, in `text-muted-foreground`, as in the audio/ui demo of the rocker switch.
- The label names the control through `aria-labelledby`, with an id from `useId`. The prop `label` is required. The other props are those of the audio/ui component, without `aria-label` and `aria-labelledby`.
- The knob takes `dragMode="vertical"` by default, from the audio/ui rule `values-knob-drag-mode`.
- The elements of a wrapper carry a `data-slot`, as the audio/ui parts do.
- `src/index.ts` exports the three components and their props types.

### The demo

`example/index.html`, `example/main.tsx`, `example/App.tsx` and `example/demo.css`. `yarn workspace ui-components dev` serves it on port 3002, from the sources, with Tailwind. It shows each control in its sizes and states, disabled included, and a System, Light and Dark switch that sets the class of `<html>`. It imports `src/styles.css` and `src/fonts.css`, and paints its body with the tokens.

### The contract and the app

- `packages/sclang-rpc-bridge/src/plugin.ts`: `SHARED_MODULES` gets `ui-components`, and `SDK_VERSION` becomes 7.
- `packages/sclang-rpc-bridge/src/rstack/library.ts`: `pluginLibrary` adds an externals function after the map of the shared modules. It fails the build on an import of any subpath of `ui-components`, such as `ui-components/styles.css`, with a message that names the fix. The page of the app holds the one copy of the code and of the sheet. A second sheet comes after the sheet of the app, and its tokens win.
- `src/plugins/shared.ts`: `"ui-components": uiComponents`, from `import * as uiComponents from "ui-components"`.
- `src/main.tsx` imports `ui-components/styles.css` before its other imports, and `index.html` gets `class="dark"`. `App.css` keeps its colors and its font on `:root`, so the chrome of the app does not change.
- The app takes the compiled sheet from `dist`, and its `rsbuild.config.ts` gets no Tailwind plugin. That plugin runs every CSS file of a page through Tailwind and Lightning CSS, Monaco's included. So the sheet changes only at `yarn build:packages`, which `dev`, `dev:tauri` and `build` already run first.
- The root: the workspace and the dependency `"ui-components": "workspace:*"` in `package.json`, and the package in the scripts `build:packages`, `build` and `check`. The project goes into `rstest.config.ts`. In `rslint.config.ts`, `browserFiles` gets `src` and `example` of the package, and `globalIgnores` gets `src/components/audio-ui`. `.prettierignore` gets that folder too.

### The example plugin

- `package.json`: `ui-components` through `portal:`, and in `resolutions`. Its install runs with `YARN_NPM_MINIMAL_AGE_GATE=0`, for the kernel of UI SDK.
- `sclang/classes/Example.sc`: `~pan` at 0 and `~gate` at 1 become control buses next to `~freq`, and the synth maps all three with `asMap`. `~synth` stays the last assignment, because `booted()` in `test/harness.ts` waits for it. `Pan2` lowers each channel by 3 dB at the center.

  ```supercollider
  SynthDef(\scAppExample, { |freq = 440, amp = 0.1, pan = 0, gate = 1|
      var env = EnvGen.kr(Env.asr(0.01, 1, 0.1), gate);
      Out.ar(0, Pan2.ar(SinOsc.ar(freq), pan, amp) * env)
  }).add;
  ```

- `src/control-bus.ts`: `useControlBus(name)`, the code of `Slider.tsx` for any bus `~<name>`. It follows the bus with `getSynchronous`, and sets it at most once per frame with `oncePerFrame` of `scale.ts`.
- `src/Freq.tsx` replaces `src/Slider.tsx` and `src/Slider.module.css`. It is a horizontal `Fader` from 0 to 1 with step 0.001, through `freqAt` and `positionOf` of `scale.ts`. Its readout in Hz always shows.
- `src/Pan.tsx`: a `Knob` from -1 to 1 with step 0.01, `anchor={0}` and `defaultValue={0}`, with the readout of `panText`, a new function of `scale.ts`.
- `src/Gate.tsx`: a `RockerSwitch`, on while `~gate` is above 0. A flip sets 1 or 0.
- Each widget keeps the note of the slider: the error, `waiting for sclang`, `~<name> is not a control bus`, or what the bus does.
- `plugin.config.ts`: the widgets `example.freq`, `example.pan`, `example.gate` and `example.scope`. `src/App.tsx` shows the four.
- `src/index.tsx` imports `ui-components/styles.css` and `ui-components/fonts.css`, then `global.css`.
- `global.css`, `App.module.css` and `Scope.module.css` move to the tokens, such as `var(--foreground)`, `var(--muted-foreground)`, `var(--input)` and `var(--border)`. The boxes and the menus of the Scope get back the border and the background that preflight removes. The canvas stays black, as in the window of `s.scope`.

### The run-sc-app skill

- `driver.ts`: the check of the classes skips the elements inside a `[data-slot]` element, whose classes the library shares on purpose. A new command, `scheme light|dark`, emulates `prefers-color-scheme` through CDP.
- The flows find the controls by role and name, such as the slider named `Freq`. If a value set on the input of the fader does not move it, the flows drive it with the keyboard. The texts of the widgets and the rows of the sine on the canvas get measured again.

### .mcp.json

The shadcn server runs the CLI of the workspace: `yarn workspace ui-components shadcn mcp`. So the lockfile pins its version, the gate covers its dependencies, and the server finds `components.json`.

## Tests

Each test comes before the code that it covers.

- `plugins/example/test/scope.test.ts`, with the real sclang:
  - "~gate at 0 silences the sine of the example, and at 1 it plays again". Bug: the gate does not read `~gate`, or the envelope never closes.
  - "~pan at -1 leaves the right channel of the sine silent". Bug: `pan` does not read `~pan`, or the SynthDef has no `Pan2`.
- `plugins/example/src/scale.test.ts`: "panText reads -0.5 as L 50, 0 as C and 0.5 as R 50". Bug: the readout swaps left and right.
- `packages/ui-components/test/labels.test.tsx`, in happy-dom: "Knob, Fader and RockerSwitch take their accessible name from their label". Bug: a label that names nothing.
- `packages/sclang-rpc-bridge/test/rstack/library.test.ts`: "a library that imports ui-components/styles.css fails, and the message names the rule". Bug: each plugin injects a second sheet into the page of the app.

The test "plays the sine of the example, whose frequency follows ~freq" keeps its scope of channel 0. It counts zero crossings, so the 3 dB of `Pan2` do not change it. The widgets reuse the subscription of the slider, which the flows of run-sc-app cover.

## Order

0. Make a git worktree on `feat/ui-components` from `main`, because other sessions share this checkout. Copy this plan to `plans/ui-components.md`.
1. The package, the setup with the CLI, the theme, and the fixes of the copied files. Check: `tsc -p` of the package, `rslib build`, and the utilities of the three controls in `dist/styles.css`.
2. The label test, then the wrappers and `src/index.ts`.
3. The demo. Check: screenshots in Light, Dark and System.
4. The library test, then the contract, the check of `pluginLibrary` and the app. Check: `tsc -b` of the app, which compiles the copied files.
5. The sclang tests and the test of `panText`, then `Example.sc` and `panText`.
6. The widgets, the hook, the CSS of the example, `plugin.config.ts`, and the install of the example.
7. The driver and the flows of run-sc-app, then `.mcp.json`.
8. The docs:
   - `packages/ui-components/README.md`, new.
   - `docs/plugins.md`: the shared module and its rule, the tokens for the CSS of a plugin, the widgets and the buses of the example, `SDK_VERSION` 7.
   - `docs/architecture.md`: the part, and the graph of the workspaces.
   - `docs/app.md`: the page imports the sheet and sets `class="dark"`.
   - `docs/development.md`: the demo on port 3002, the project of the tests, the build of the sheet, and the folder that rslint and Prettier skip.
   - `CLAUDE.md`: the command of the demo, and the place of the package.
   - `plans/roadmap.md`: phase 4 takes `SDK_VERSION` 8.
9. When the checks pass, commit on the branch. Ask before the push and the PR.

## Verification

- Run `yarn check`, `yarn test`, `yarn test:sclang` and `cargo test` in `src-tauri`. Before each compile, follow the memory rules: `ps`, `memory_pressure -Q`, and `/usr/bin/time -l`, with the numbers in the memory `build-timings`.
- The demo in headless Chrome through the driver: screenshots in Light, Dark and System, with `scheme` for System.
- The page of the example alone, with `yarn sclang` and the flow of run-sc-app. The fader, the knob and the switch follow `~freq.set`, `~pan.set` and `~gate.set` from the pipe. A move of each control changes its bus in sclang. Screenshots with `scheme light` and `scheme dark`.
- The plugins in the page of the app, with `SC_APP_PLUGINS_DIR`: the smoke checks pass, and the editor looks as before preflight.
- The real app with `app.sh`: a screenshot of the dark window, with the three controls in the panel. The gate stops and starts the sound, and the knob moves it between the speakers.
- The shadcn server of `.mcp.json` answers `initialize` on its stdio.
