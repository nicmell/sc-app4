# Plan: the app and the example on the design system of ui-components

## Context

PR #51 gave sc-app the workspace `ui-components`, on audio/ui and shadcn/ui, with `Knob`, `Fader` and `RockerSwitch`. The rest of the UI still uses hand-written controls and the colors of GitHub Dark:

- The Scope of the example has native menus, number boxes and range sliders, and a note with the frames of its cycle.
- The app has a status bar of text, an output panel in a `<pre>`, a loader with a CSS spinner, failure messages as plain text, a fixed grid, and the GitHub Dark theme in Monaco.

On 2026-12-09 the user asked to make that UI coherent with the design system, and to put the parts that the app and the plugins share in `ui-components`, built with shadcn and audio/ui.

The user took these decisions on 2026-12-09:

1. The rate menu and the style menu of the Scope become shadcn ToggleGroups.
2. The yZoom and the cycle of the Scope become zoom bars inside its view, which gestures change, as on the waveform of the audio/ui audio editor. The bars show no number. A prop sets the start of each axis: `zoom`, as now, and a new `yZoom`. Gestures change the axis after that.
3. No visible frame around the widgets for now.
4. Monaco takes its theme from the tokens.
5. The split between the editor and the plugin panel, and the split between the editor and the output panel, become draggable. Their sizes reset at each reload. The output panel gets a clear button.
6. One PR.

Measured or read on 2026-12-09:

- The shadcn registry of the style `base-nova` holds 65 items. This plan copies `toggle-group` with `toggle`, `button`, `alert`, `spinner`, `empty`, `scroll-area`, `resizable`, `tooltip`, and `input-group` with `input` and `textarea`. They import `@base-ui/react`, `class-variance-authority` and `cn`.
- `resizable` uses the API of version 4 of `react-resizable-panels`: `Group`, `Panel` and `Separator`. Version 4.27.0 passes the 7-day gate, and its peers take React 19.
- audio/ui `parameter-field` (691 lines) commits a value on Enter, on leaving the field, at each step and at the end of a scrub. It refuses text with no number. Those are the behaviors of the `NumberBox` of the Scope.
- `parameter-field` imports `typed-value`, a `.ts` file, by the name of the package. The README of ui-components says that such an import needs an export of its own, because the export `./components/*` gives `.tsx` files.
- audio/ui `led` takes `on`, `tone` (`primary` or `destructive`), `blink` and `label`.
- The waveform of the audio editor: `mod` with the wheel, or a pinch, zooms. Over its level ruler, it zooms the levels. `+`, `-` and `0` zoom in, out and to fit. A plain wheel scrolls time, and the page keeps the wheel when nothing scrolls. Its scrollbar is `h-2 border-y bg-muted`, with a thumb of `bg-foreground/25`, and `bg-foreground/40` on hover.
- The waveform hands these gestures to `createViewport` of `@ui-sdk/core`. That function pans and zooms in two dimensions with one scale, and it runs on the primitive kernel of ui-sdk. It takes a trackpad pinch as a wheel with `ctrlKey`, which is how Chromium sends it.
- The Stethoscope specs in `plugins/example/src/stethoscope.ts`: the cycle goes from `bufsize` down to 64 frames on an exponential scale, and goes to sclang as `zoom = 1024 / cycle`. yZoom goes from 0.125 to 16, exponential, and changes only the canvas. `stethoscope.test.ts` tests the two slider scales.
- The app loads a plugin only when its `sdkVersion` equals the `SDK_VERSION` of the app (`src-tauri/src/plugins.rs`).
- shadcn `ScrollArea` keeps its viewport inside. `src/OutputPanel.tsx` needs that element to follow new text. The smoke checks of run-sc-app read `.output` as the element that scrolls.
- Monaco takes its theme from a VS Code theme JSON, which an extension registers in `src/editor/services.ts`. The tokens are oklch values, and a VS Code theme takes hex values. The editor has `automaticLayout: true`, so it follows the size of a split.

## Implemented

Implemented on 2026-12-09, on the branch `feat/design-system`. What changed against the text below:

- The view of `ZoomFrame` takes no focus: jsx-a11y refuses a `tabIndex` on an element that is not a control. So `+`, `-` and `0` go to the focused bars, with the arrows, the Page keys, Home and End.
- The range input of a bar stepped by a thousandth of its travel, too little for a key. So the frame handles the keys itself, with the steps of ui-sdk, and the input has 20 values, for the increments of a screen reader.
- happy-dom 21 leaves `ctrlKey` and `metaKey` out of a `WheelEvent`, so the tests of the wheel set them on the event.
- The planned test of `StatusBar` checks a class of the LED, not its color. So the smoke test checks the colors of the LED in Chrome. After the review of the user, the text and the light of a status of sclang are functions of the status bar: `Shell.tsx` of the app holds them, and the page alone of the example has its own. `statusText` left `sclang-rpc` with them.
- The Clear button belongs to `LogView`, as `onClear`, so the app needs no icons of its own.
- After the review of the user, the editor keeps the themes of GitHub, against decision 4: GitHub Dark or GitHub Light, by the color scheme of the page. The app no longer forces the dark variant, and follows the color scheme of the system. The theme from the tokens went, with its reader of `oklch()` and `lab()`.
- react-resizable-panels 4 sets `height: 100%` on a group, and wraps the children of a panel in a block of its own size. So the parts of the window take `height: 100%`, and the demo puts its group in a box of 200 px.
- The fake sclang of the smoke test answered `hello` at once after `unreachable`, so the status went back to ready before the check read it. That check failed on `main`. The fake now answers nothing after `unreachable` until an `eval`, and the check passes.
- The check of the classes of the plugins skipped every element inside a `[data-slot]`, and the plugin panel is one now. It skips the slots inside a widget.
- The wrapper of a panel has `overflow: auto`, so it cut the hovers of Monaco at the edge of the editor. The editor sets `fixedOverflowWidgets`, and its hovers show over the plugin panel again, as on `main`. Only the language server gives a hover, so the check is a step of the flow of run-sc-app with the real sclang.
- The real app showed two bugs of `LogView`. After a Clear while scrolled up, the output did not follow new text: no scroll event comes for a text that fits. And an output that its split made shorter lost its end: the scroll event of a step of the resize comes after the next step, and read a gap. A text that fits now counts as the end, a `ResizeObserver` keeps the end, and only a scroll up leaves it. Two checks of the smoke test reproduce them.
- On 2026-12-09, a pinch of the user on the trackpad zoomed the scope in the real app. So WebKit sends a pinch as a wheel with `ctrlKey`, like Chromium, and the frame takes no `gesturechange`. In the real app, `app.sh` checked the Clear button, the wheel with Cmd over the scope, and a drag of each split.
- The review of the branch found a lockfile of the example without `react-resizable-panels`, a scrub of the fields of the scope with Alt that sent fractions, and a change of the scheme that the editor missed while its services started. They are fixed. A drag with Alt runs under the pointer lock of Base UI, which happy-dom lacks, so no test covers it.
- `main.tsx` renders the app in place of the Shell of the start, so the Shell mounts again and the splits take their defaults. The start command answers within a second after the page loads, and the loader that follows belongs to the app, whose Shell keeps its splits. So the splits stay without a memory of their own.
- A closed page leaves its scope in sclang, because headless Chrome closes without the cleanup of the widget. This came before this branch, and stays.

## Design

### ui-components

Copies, with the shadcn CLI of the package:

- shadcn into `src/components/ui/`: the items above.
- audio/ui into `src/components/audio-ui/`: `parameter-field`, `typed-value` and `led`.
- `src/components/ui/` follows the rule of `src/components/audio-ui/`: out of rslint and Prettier, checked by tsc, with the fixes that `tsconfig.base.json` needs.
- `package.json` gets `react-resizable-panels` 4.27.0, and the export `./components/audio-ui/typed-value`.

`ZoomFrame`, new in `src/`:

- A view that its child draws, with a time bar along its bottom edge and a level bar along its right edge, in the look of the waveform's scrollbar.
- Each axis takes a label, a `zoom` that grows as the axis zooms in, its `min` and its `max`, and `onZoomChange`. The scale is exponential.
- The gestures follow the waveform:
  - `mod` with the wheel, or a pinch, zooms the levels over the level bar, and time anywhere else in the frame.
  - A plain wheel stays with the page, as on the waveform when nothing scrolls. A page of the scope starts at its first frame, and its levels sit around the middle, so nothing scrolls.
  - A drag along a bar zooms its axis.
  - Each bar is a `slider` that takes focus, and its arrow keys and Page keys zoom its axis. On the focused view, `+`, `-` and `0` zoom time in, out and back to its start.
- The thumb of a bar shrinks as its axis zooms in, and shows no number. The time thumb starts at the left edge, and the level thumb sits in the middle.
- React adds its `onWheel` listener as passive, where `preventDefault` does nothing. The frame adds its own listener with `passive: false`, so that a zoom does not also scroll the page.
- The frame keeps the gesture model of the waveform, but not the code of `createViewport`, because the scope zooms each axis alone and pans neither.
- Chromium sends a pinch as a wheel with `ctrlKey`. The real app runs in WebKit. The check in the real app tells whether WebKit does the same or sends `gesturechange`. If it sends `gesturechange`, the frame takes that event too.

Two more components in `src/`:

- `StatusBar`: an audio/ui `Led` and the text of the status. Its `light` is `on`, `waiting` (blinks) or `error` (destructive). The app and the page alone of a plugin use it.
- `LogView`: text in the mono font, in a Base UI scroll area with the `ScrollBar` of shadcn. It follows new text, unless the user scrolled up, as `OutputPanel.tsx` does now.

The rest:

- `src/index.ts` exports the copied parts that the app and the plugins use, as they are: `ToggleGroup`, `ToggleGroupItem`, `ParameterField`, `Alert` and its parts, `Button`, the parts of `Tooltip`, `Spinner`, the parts of `Empty` and the parts of `Resizable`. These parts have their own labels, so they need no `ControlField`. It also exports `ZoomFrame`, `StatusBar` and `LogView`.
- A new export of the shared module breaks an app that lacks it, so `SDK_VERSION` becomes 8 in `packages/sclang-rpc-bridge/src/plugin.ts` and in `src-tauri/src/plugins.rs`. Phase 4 of `plans/roadmap.md` takes 9.
- The demo gets a section for each new component. Its switch of the color scheme becomes a ToggleGroup.

### The example plugin

`plugins/example/src/Scope.tsx`:

- The rate and the style become ToggleGroups with one choice: Audio and Control, then Tracks, Overlay and X/Y.
- The index and the channels become `ParameterField`s, with the ranges of now. A commit calls `example.scope`, and the field shows the value sent until sclang answers, as the `NumberBox` does now. `NumberBox` goes.
- The canvas goes inside a `ZoomFrame`:
  - Time is the `zoom` of `Server:scope`, from `1024 / bufsize`, the whole buffer, to 16, which shows 64 frames. A change calls `example.scope` at most once per frame, as the cycle slider does now.
  - The levels are the yZoom, from 0.125 to 16, on the canvas only.
  - The prop `zoom` sets the start of time through the first call, as now. A new prop `yZoom` sets the start of the levels, like the `yZoom` of a Stethoscope.
- The note shows no frames. An error goes into a destructive `Alert`, and the warning of X/Y with one channel goes into an `Alert`. "waiting for sclang" stays as muted text.
- `stethoscope.ts` keeps `zoomOf`, the bounds of the two axes, `columnRanges`, `WAVE_COLORS` and `STYLES`. The functions of the slider positions and their two tests go, because the frame holds the exponential scale.
- The range inputs and their styles leave `Scope.module.css`.

`plugins/example/src/App.tsx` shows its status with `StatusBar`. Freq, Pan and Gate do not change.

### The app

- `src/Shell.tsx`: a horizontal `ResizablePanelGroup` of the left column and the plugin panel, 50 and 50. In the left column, a vertical group of the editor and the output panel, 68 and 32. No saved sizes.
- `src/OutputPanel.tsx`: a `LogView`, with a ghost `Button` at its top right that clears it, with a Phosphor icon and a `Tooltip`. `src/output.ts` gets `clearOutput()`.
- The status bar becomes a `StatusBar`. `ready` lights it, `connecting` makes it blink, and the other states give it the error tone.
- The loader becomes a `Spinner` in an `Empty`, with the text of now.
- The failures of `src/plugins/index.tsx` and of `WidgetBoundary` in `PluginSlot.tsx` become destructive `Alert`s.
- `src/App.css` takes its colors from the tokens. It keeps its undo of the reset of the sheet only for what remains of its own: `line-height` and `tab-size` on `:root`, and the rule `all: revert` inside Monaco.
- `src/editor/theme.ts`, new: `oklchToHex(value)`, and `tokenTheme(read)`, the VS Code theme of the app. It takes the colors of the editor from the tokens, such as `editor.background` from `--background`, the widgets from `--popover` and `--border`, and the cursor from `--primary`. It keeps the syntax colors of GitHub Dark. `services.ts` registers it in place of GitHub Dark, and reads the tokens with `getComputedStyle` of `<html>`, after the sheet loads.

## Tests

Each test comes before the code that it covers.

- `packages/ui-components/test/ZoomFrame.test.tsx`, in happy-dom:
  - "`mod` or Ctrl with the wheel over the view zooms time, and a plain wheel stays with the page". Bug: a plain wheel zooms, so the plugin panel stops scrolling, or a pinch does nothing.
  - "`mod` with the wheel over the level bar zooms the levels and not time, and stops at their end". Bug: the zoom goes to the wrong axis, or past `max`.
  - "the arrow keys on a focused bar zoom its axis". Bug: the zoom has no keyboard access.
  - "`+`, `-` and `0` on the focused view zoom time, and `0` brings back its start". Bug: the keys of the waveform do nothing.
- `packages/ui-components/test/StatusBar.test.tsx`: "each light of the status bar gives the LED its state and its tone". Bug: an error shows the light of a ready sclang.
- `plugins/example/src/Scope.test.tsx`: the tests of now find the controls by their new roles. Two new tests:
  - "`mod` with the wheel over the scope calls example.scope with a shorter cycle, down to 64 frames". Bug: a gesture moves the bar and not the scope in sclang, or goes past the Stethoscope's range.
  - "the prop yZoom sets the start of the level bar". Bug: the prop does nothing.
- `src/editor/theme.test.ts`:
  - "oklchToHex converts white, black, the sky primary and a color with alpha". Bug: the editor gets colors far from the tokens.
  - "the theme takes the colors of the editor from the tokens". Bug: the editor keeps the GitHub Dark background.
- The smoke test of run-sc-app:
  - "the clear button empties the output panel". Bug: the button does nothing.
  - "a drag on the handle of the split resizes the editor". Bug: the panels do not move, or Monaco keeps its old width.
  - The checks of the output read the viewport of the `LogView`. The check of the reset follows the new parts of the window. The check of the six colors of the code holds, because the syntax colors stay.
- The flow of the Scope in run-sc-app: a drag on the time bar zooms the cycle in sclang. happy-dom has no layout, so a drag test runs in Chrome.

## Order

0. Check `ListAgents`, `git worktree list` and `git status`, as the memory of the shared checkout says. Make the branch `feat/design-system` from `main` in a worktree in the scratchpad. Run `yarn install --immutable`, `yarn --cwd plugins/example install --immutable` and `yarn build:packages` there. Copy this plan to `plans/design-system.md`.
1. ui-components: the copies and their type fixes, the tests, then `ZoomFrame`, `StatusBar` and `LogView`, the exports, `SDK_VERSION` 8 and the demo.
2. The example plugin: the tests, then the Scope and the status of the page alone.
3. The app: the tests, then the theme, the splits, the output panel, the status bar, the loader, the alerts and `App.css`.
4. The run-sc-app skill: the smoke checks, the flows of the Scope, and the driver commands `wheel X Y DELTA [mod]` and `drag X1 Y1 X2 Y2`.
5. The docs: `packages/ui-components/README.md` (the new parts, `src/components/ui/`, and the rule that a copied part with its own label needs no wrapper), `docs/plugins.md`, `docs/app.md`, `docs/development.md`, `CLAUDE.md` and `plans/roadmap.md`.
6. A report to the user. The commit, the push, the PR and a review come when the user asks for them.

## Verification

- `yarn check`, `yarn test`, `yarn test:sclang` and `cargo test` in `src-tauri`. Before each compile, follow the memory rules: `ps`, `memory_pressure -Q` and `/usr/bin/time -l`.
- The demo in headless Chrome: screenshots with `scheme light` and `scheme dark`, and with the class of `<html>`.
- The page alone of the example with the real sclang, on the free ports: the toggles and the fields change the scope, `mod` with the wheel and a drag zoom the cycle, and the level bar zooms the levels. Screenshots in light and dark.
- The page of the app with the plugins: the smoke checks, and a hover of `SinOsc` in the new theme.
- The real app from the worktree, with a `config.json` of free ports in its `appdir`: a screenshot of the window, a drag of each split, and the clear button.
- The user pinches the scope on the trackpad in the real app, because the driver cannot make a pinch. That tells whether WebKit sends a pinch as a wheel with `ctrlKey`.
