# Plan: the layout of ui-components, with an inventory of its copies

## Context

`packages/ui-components` holds the design system of sc-app: the copies that the shadcn CLI makes of the items of shadcn/ui and audio/ui, and the components of our own. Today our components sit at the root of `src/`, next to `index.ts` and the sheet, and nothing records which items of the registries the package holds. The README lists them by hand.

On 2026-12-09 the user asked for a layout that keeps our code apart from the copies, and for an inventory of the copies. The user took these decisions:

1. Our components go to `src/design/`, one folder per component.
2. The demos go to `example/demos/`, one module per component.
3. The inventory is `installed.json`.
4. No folder of patches and no registry script.

Measured or read on 2026-12-09:

- The CLI writes the files of audio/ui into `src/components/audio-ui/` whatever the aliases of `components.json`, and those of shadcn/ui into the folder of the alias `ui`, `src/components/ui/`. So the copies stay in `src/components/`.
- An item of audio/ui can bring items of its own. `knob` brings `knob-react` (`knob/core.ts`, `knob/react.tsx`), `fader` brings `fader-react` (`fader/core.ts`, `fader/react.tsx`, `measured-box.ts`), and `parameter-field` brings `typed-value` and the `input-group` of shadcn/ui. `input-group` brings `button`, `input` and `textarea`, and `toggle-group` brings `toggle`. In all, 8 items of audio/ui with 11 files, and 12 items of shadcn/ui with one file each.
- `shadcn info --json` lists only the items of shadcn/ui. `shadcn add --dry-run` and `--diff` compare the copies with the registry.
- The Rslib entry `./src/**` and the `@source` of `src/styles.css` already cover `src/design/`. Rstest takes `test/**`, and Rslib does not build `example/`. So the move needs no exclusion.
- Rsbuild references the module types of Rspack, which declare `import.meta.webpackContext`, and `example/env.d.ts` references those of Rsbuild. So the demo collects its modules with a typed call.

## Implemented

The branch follows the plan, with these changes:

- The entry of Rslib leaves Markdown out, with `!./src/**/*.md`. The plan said that the move needed no exclusion. But Rslib takes every file that `./src/**` matches, and it built the READMEs of `src/design/` as JavaScript.
- A demo module takes the name of its component with `Demo`, such as `KnobDemo.tsx`, because rslint names a `.tsx` file after its main component. Its row is its default export, next to `title`.
- `App.tsx` sorts the keys of the context in a statement of their own, which `unicorn/no-array-sort` allows. `toSorted()` needs the lib `ES2023`, and the browser projects take `ES2022`.
- `docs/development.md` stays as it is. It names the copies only in its section on Prettier. So the README of the package owns the inventory, and `CLAUDE.md` points to it.
- The SKILL.md of run-sc-app names the inventory among the tests of the package.

The checks:

- `yarn check` in the hook of each commit, and `yarn test`.
- `yarn build:packages`: `dist/design/` holds a module and its types for each component, and `dist/index.js` exports the same 28 names. `dist/styles.css` is the same file as the sheet built from `main`.
- The test of the inventory fails on a missing entry, on a file without an entry, and on a file of two items.
- The smoke test of run-sc-app: 25 checks, and 27 with the example plugin.
- The demo: 11 sections in the order of their file names, in light, dark and forced light. Add and Clear work in the log.

## Design

### Layout

```
packages/ui-components/
├── components.json          the configuration of the shadcn CLI, unchanged
├── installed.json           the inventory of the copies
├── src/
│   ├── components/          the copies of the CLI: ui/ for shadcn/ui, audio-ui/ for audio/ui
│   ├── design/              our components, one folder each
│   │   ├── control-field/ControlField.tsx
│   │   ├── knob/Knob.tsx   fader/Fader.tsx   rocker-switch/RockerSwitch.tsx
│   │   ├── zoom-frame/ZoomFrame.tsx, README.md
│   │   ├── status-bar/StatusBar.tsx
│   │   └── log-view/LogView.tsx, README.md
│   ├── lib/utilities.ts     cn, the alias utils of the CLI
│   ├── styles.css  fonts.css
│   └── index.ts             the public API
├── example/                 the demo page
│   └── demos/               one module per component
└── test/
```

- `git mv` moves each component with its history. The imports become relative to the new folders, such as `../../components/audio-ui/knob.tsx` and `../control-field/ControlField.tsx`. `src/index.ts` takes the new paths, and exports the same names.
- The tests stay in `test/`: next to the components, they would need exclusions from the Rslib entry and from the types of `dist`.
- The exports of the package do not change, so `SDK_VERSION` stays 8.

### installed.json

A map from the name of each item, as `shadcn add` takes it, to the files that it writes, relative to the package:

```json
{
  "@audio-ui/fader": ["src/components/audio-ui/fader.tsx"],
  "@audio-ui/fader-react": [
    "src/components/audio-ui/fader/core.ts",
    "src/components/audio-ui/fader/react.tsx",
    "src/components/audio-ui/measured-box.ts"
  ],
  "alert": ["src/components/ui/alert.tsx"]
}
```

- It lists the items that an item brings as items of their own, so every copied file has one owner.
- `test/installed.test.ts` holds it to the files of `src/components/`.
- The README replaces its table of the copies with a pointer to the file, and tells how to add or update an item: `shadcn add`, then its entry, with the entries of the items that it brings.

### Demos

- `example/demos/<name>.tsx` exports `title`, the title of its section, and the component of its row. The titles stay those of now, such as "Zoom frame", which the demo flow of run-sc-app finds by `aria-label`.
- The helpers of one demo move with it: `panText` and `hzText` to the knob, `sinePoints` to the zoom frame.
- `example/App.tsx` keeps the header with the switch of the color scheme, and renders a section for each module of `import.meta.webpackContext("./demos")`, in the order of their file names. A guard checks the `title` and the component of each module.

### Docs

- `packages/ui-components/README.md` becomes the index of the package: what it holds, the layout above, the components with a link to the README of a folder where one exists, the copies through `installed.json`, the theme, use, the demo and the build.
- `src/design/zoom-frame/README.md` takes the contract of `ZoomFrame` from the README of the package: its axes, its gestures, its keys and its thumbs. `src/design/log-view/README.md` takes that of `LogView`. The notes on the controls and on `StatusBar` stay in the README of the package.
- `docs/development.md` names `installed.json` and its test next to the copies. The line "Shared UI" of `CLAUDE.md` names `src/design/` and `installed.json`.

## Tests

The test comes before the inventory.

- `test/installed.test.ts`: "every copied file of src/components belongs to one item of installed.json, and every file of an item exists". Bug: an item that the CLI adds, updates or removes without its entry, so the inventory no longer says what the package holds. The test reads the files of `src/components/` from the disk, and `installed.json` as JSON, the way `test/aliases.test.ts` reads `components.json`.

The move changes no behavior. The tests of now cover the moved components through `src/index.ts`.

## Order

0. Check `ListAgents`, `git worktree list` and `git status`, as the memory of the shared checkout says. Make the branch `feat/ui-components-layout` from `main` (d741414) in a worktree in the scratchpad, and run the installs and `yarn build:packages` there. Copy this plan to `plans/ui-components-layout.md`.
1. The test of the inventory, then `installed.json`. Commit.
2. The move of the components to `src/design/`, their imports and `src/index.ts`, and the READMEs of `zoom-frame` and `log-view`. Commit.
3. The demos in `example/demos/`, and the collecting `App.tsx`. Commit.
4. The README of the package, `docs/development.md` and `CLAUDE.md`. Commit.
5. A report to the user. The push, the PR and a review come when the user asks for them.

## Verification

- `yarn check`, also in the hook of each commit, and `yarn test`.
- `yarn build:packages`: `dist` holds `design/` with the modules and their types, and `dist/index.js` exports the same names as before.
- The test of the inventory fails when an entry goes from `installed.json`, and when a copied file has no entry. Check both by hand once, then restore.
- The smoke test of run-sc-app, with and without the example plugin.
- The demo flow of run-sc-app: every section renders, in light and dark, and the switch of the color scheme works.
