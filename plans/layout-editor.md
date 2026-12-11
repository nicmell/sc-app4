# Plan: the layout editor

## Context

The panel of the window shows every widget of every plugin once, in a fixed order. Each control is bound to a fixed name (`~freq`, `~pan`, `~gate`). The user wants a layout editor in that panel. They drag widgets into nested containers, and bind each widget to any ~variable of the snippet. The layout comes back after a restart.

The Claude Doc [Editor di layout: architettura e piano](https://claude.ai/artifact/XmXARLQReau4uQukhrZ3tQ) holds the architecture, the mockups and 15 points to decide. On 2026-12-11 the user accepted the proposal of all 15 points. They asked for one branch, one commit for each step, with no attention from them, and no input in the real app window.

Outcome: the branch `feat/layout-editor` with the commits of steps 0 to 7, and a pull request that nobody merges. Each commit is green on `yarn check`, `yarn test` and `cargo test`.

Three analysts checked this plan against the code at `11e418c`. Their findings are in the text below.

## Decisions that this plan carries

| Topic               | Decision                                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Drag and drop       | `@dnd-kit/react` 0.5.3, exact version. `useDraggable`, `useDroppable` and `DragOverlay` only. An insertion line shows the target, and the layout changes once, at the drop. No `useSortable`.          |
| Editor              | Our own, in `src/layout/`. First version: palette, drag, selection, configuration, deletion. No undo, no copy and paste, no keyboard drag.                                                             |
| Shape of the layout | The slots of Puck: a node is `{ type, props }`, and the children of a container are an array in one of its props. `props.id` and `props.layout` are reserved.                                          |
| Fields              | Data in `plugin.config.ts`, a closed set that the app renders: `text`, `number`, `select`, `radio`, `variable`.                                                                                        |
| Containers          | Only the app has them: `Grid`, `Flex`, `Section`. The contract of a plugin has no `slot` field.                                                                                                        |
| Binding             | The widget chooses by the class of the value. A number: `put` on the environment, as `EnvirGui`. A `Bus`: `getSynchronous` and `set`, as today. Any other class: disabled, with the class in its note. |
| Environment         | `currentEnvironment` as the quark resolves it. No NodeProxy binding in this branch.                                                                                                                    |
| Polling             | One `subscribe` per widget, `dt` 0.1, as a `JITGui`. Measured: 50 subscriptions cost 0.03 s of CPU in 10 s.                                                                                            |
| Files               | `layout.json` and `snippet.scd` next to `config.json`. Only Rust writes them.                                                                                                                          |
| Panel in edit mode  | One side column of 200 px with two tabs, Palette and Configure. Widgets stay live and take no input.                                                                                                   |
| `ControlsSine`      | Leaves the plugin. Its code becomes a region of the first text of the editor.                                                                                                                          |
| Scope               | Its fields are the first values, as the arguments of `Server:scope`. Its own controls last for the session.                                                                                            |
| Quark               | No change. `roots`, `inspect`, `subscribe` and `perform` are enough (measured on sclang 3.14.1).                                                                                                       |
| Real app            | No input in the real window. One start without input after step 6. Two manual checks go to the user, in the pull request.                                                                              |

What changed against the Claude Doc, and why:

- One branch and one commit per step, not one branch per step: the user asked for it.
- Step 0 of the doc, the spike, is gone. Its measurements are the first task of step 3, each with a fallback.
- Point 15 takes its alternative: no code releases a handle. The proposal was wrong. The quark keeps one handle for each object, for the whole page (`Objects.sc:89`), and `release` drops it for every user (`Objects.sc:165`). The `put` of a number answers the Environment, with the handle that every widget writes through: a release of that `ref` breaks every later write. A list of the variables, opened again, creates no new handle. So the growth is one handle for each object that the page ever saw, until the next `hello`.
- The types of the app elements are `Grid`, `Flex` and `Section`, not `layout/grid`. A plugin id is lowercase, and a widget type always holds a `/`, so no plugin can take those names.
- A `number` field can be `optional`: an empty input gives `null`. Step 6 needs it for `minval` and `maxval`. The Scope needs it for `numChannels`: if that is nil, `Server:scope` chooses it.
- The type of a field is `WidgetField`, not `Field`: the shadcn item `field` exports a component `Field`, and the inspector imports both.
- The variable field is an `Autocomplete` of our own on Base UI. The registry has no such item, and the Base UI combobox takes no value outside its list.
- The Scope has no `yZoom` field: the component reads it once, into its state (`Scope.tsx:92`), so a later change of the field does nothing.
- The store has three commands for both files, and one of them keeps a broken file aside.
- The hook `useVariable` is private to `plugins/controls`. Its tests go through the widget `Knob`.

## The design after this branch

### The contract, version 12

`packages/sclang-rpc-cli/src/plugin.ts`:

```ts
export const FIELD_TYPES = [
  "text",
  "number",
  "select",
  "radio",
  "variable",
] as const;
export const RESERVED_PROPS = ["id", "layout"] as const;

export interface Option {
  label: string;
  value: string | number | boolean;
}

export type WidgetField =
  | { type: "text"; label?: string }
  | {
      type: "number";
      label?: string;
      min?: number;
      max?: number;
      step?: number;
      optional?: boolean;
    }
  | { type: "select" | "radio"; label?: string; options: readonly Option[] }
  | { type: "variable"; label?: string };

/** What a plugin author writes: `defineWidget` ties fields, defaults and the props of the component. */
export interface Widget<Props> {
  title: string;
  fields?: { [Name in keyof Props]?: FieldOf<Props[Name]> };
  defaultProps?: Props;
  component: () => Promise<{ default: ComponentType<Props> }>;
}

/** What the manifest carries at `metaData.scApp.widgets[id]`. */
export interface ManifestWidget {
  title: string;
  fields: Record<string, WidgetField>;
  defaultProps: Record<string, Json>;
}
```

- `SLOTS`, `SlotId`, `isSlot` and both `slot` members leave. `isWidgetField(value)` joins the contract: the CLI and the page both use it.
- `tsc` must refuse a default of the wrong type and a field whose name is no prop. It must accept widgets with different props in one `widgets` object, and props declared as an `interface`. No `any` and no type assertion (`no-unsafe-type-assertion` is an error).
- Measured with TypeScript 6.0.3 and the flags of `tsconfig.base.json`:
  - `ComponentType<never>` does not erase the props: the class half of `ComponentType` refuses it. The erased widget of `PluginConfig.widgets` types its module as `{ default: unknown }`, and its fields as `{ [name: string]: WidgetField | undefined }`. The page already checks the module at run time (`src/plugins/load.ts:67-75`).
  - A constraint with an index signature, such as `Record<string, Json>`, refuses `interface ScopeProps`. A constraint on the props themselves works: `Props extends { [K in keyof Props]: Json | undefined }`.
- The reserved names are a check of the build, not of the types: `widgetModule` refuses a field or a default prop named `id` or `layout`. If `Props` is inferred, the type check lets an optional reserved prop through.
- The renderer gives a widget its props without `id` and `layout`.
- A widget without props, such as the one of `plugins/template`, writes neither `fields` nor `defaultProps`. The manifest then holds `{}` for both.
- `SDK_VERSION` is 12 in `plugin.ts` and in `src-tauri/src/plugins.rs:23`. The test at `plugins.rs:254` already compares them.

### The layout

`layout.json`:

```json
{
  "version": 1,
  "root": { "props": {} },
  "content": [
    {
      "type": "Section",
      "props": {
        "id": "…",
        "title": "Filter",
        "items": [
          {
            "type": "controls/knob",
            "props": {
              "id": "…",
              "variable": "cutoff",
              "layout": { "spanCol": 1 }
            }
          }
        ]
      }
    }
  ]
}
```

| Type      | Fields                               | Slot      | Fields of a child, in `props.layout` |
| --------- | ------------------------------------ | --------- | ------------------------------------ |
| `Grid`    | `numColumns` 1 to 12, `gap`          | `items`   | `spanCol`, `spanRow`, 1 to 12        |
| `Flex`    | `direction` (`row`, `column`), `gap` | `items`   | `grow`                               |
| `Section` | `title`                              | `items`   | none                                 |
| the root  | none                                 | `content` | none: a column                       |

- The type of a plugin widget is `<plugin id>/<widget id>`. A type that the registry does not know renders a placeholder and keeps its data.
- A zone is `{ parent: string | null, slot: string }`. The root zone is `{ parent: null, slot: "content" }`.
- Without a file, the layout holds each widget of each plugin once, in a column, with a copy of its default props: the panel of today.

### Files of the page, `src/layout/`

| File                                                                          | Holds                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.ts`                                                                    | The types `LayoutData`, `LayoutNode` and `Zone`, and `parseLayout(text)`. The table of the slots of each element type. The pure operations `find`, `insert`, `move`, `remove` and `setProps`.                                             |
| `elements/Grid.tsx`, `Flex.tsx`, `Section.tsx`, `elements.ts`                 | The app elements: title, fields, default props, component. A component renders `<Slot name="items" style={…} />`.                                                                                                                         |
| `registry.ts`                                                                 | `registryOf(plugins)`: the elements plus `<plugin>/<widget>` of each `LoadedPlugin`. `defaultLayout(registry)`.                                                                                                                           |
| `LayoutView.tsx`                                                              | The recursive renderer. A context gives it the two parts that differ by mode: the zone and the frame of a node. Also the error boundary of a node, the placeholder, and the cache of lazy components that `PluginSlot.tsx` holds today.   |
| `store.ts`                                                                    | The wrappers of the three commands over `invoke`, `createSaver(write, delay)`, and `loadLayout(io)`, which parses the file and sets a broken one aside. Outside Tauri (`isTauri()` is false) a load gives `null` and a save does nothing. |
| `LayoutPanel.tsx`, `layout.css`                                               | The state of the panel: the layout, the mode, the selection. It replaces `<PluginSlot>` in `src/plugins/index.tsx`. Plain CSS with the tokens of `ui-components`: Tailwind does not scan `src/`.                                          |
| `edit/EditView.tsx`, `Palette.tsx`, `Zone.tsx`, `Frame.tsx`                   | The edit mode: `DragDropProvider`, the side column, the droppable zone, the draggable frame.                                                                                                                                              |
| `edit/insertion.ts`, `edit/drop.ts`                                           | Pure: `insertionIndex(rects, pointer, flow)`, and `applyDrop(data, drop)`, which turns a finished drag into `insert` or `move`.                                                                                                           |
| `inspector/Inspector.tsx`, `inspector/fields/*.tsx`, `inspector/variables.ts` | The Configure tab: the form of the fields, the Layout group, and the list of the variables of `currentEnvironment`.                                                                                                                       |

- A node renders inside `<div data-widget="<type>" data-node="<id>">`, the direct child of its zone. That element carries the styles of `props.layout`. `data-plugin` leaves.
- The run mode mounts no `DragDropProvider`.
- UI text is in English: Run, Edit, Palette, Configure, Delete, "Drop here".
- The panel gets no `ResizablePanel`: the smoke test of the driver counts the resizable handles of the window.
- A `.test.ts` under `src/` must not reach a `.tsx` module: `tsconfig.node.json` compiles it, without `jsx`. So `model.ts`, `store.ts`, `edit/insertion.ts`, `edit/drop.ts` and `inspector/variables.ts` import no component, and not `sclang-rpc/react`. `applyDrop` gets the new node from its caller, and `listVariables` gets the service as a parameter.
- The repo mocks no module. A function with IO takes it as a parameter: `loadLayout({ load, setAside })`, `createSaver(write, delay)`. A test passes fakes.
- The layout loads once per page, in a module-level promise, as `plugins` does in `src/plugins/index.tsx:32`: under `StrictMode` an effect runs twice, and two loads set one broken file aside twice.
- Only a change by the user goes to the saver. The first state does not: a saved default layout hides a plugin that the user installs later.
- `.panel` in `App.css` becomes a flex column, and the panel of the layout takes `flex: 1; min-height: 0`. Its header stays in view, and its body scrolls. The canvas keeps a minimum width, and the body scrolls sideways in a narrow panel: at 20% of the window the panel is 220 px wide, beside a column of 200 px.

### The store in Rust

`src-tauri/src/store.rs` holds the logic, on a `&Path` of the configuration folder. `lib.rs` holds three thin commands, as it does for `start_sclang`. `start()` chooses the folder at `lib.rs:85-91` and drops it today: it returns it too, `Settings` keeps it, and each command reads `settings.0`, as `start_sclang` does at `lib.rs:119`.

| Command                  | Does                                                                           |
| ------------------------ | ------------------------------------------------------------------------------ |
| `load_store(file)`       | Gives the text of the file, or none for a missing file.                        |
| `save_store(file, text)` | Writes a temporary file with a name of its own, then renames it over the file. |
| `set_store_aside(file)`  | Renames `layout.json` to `layout.invalid.json`, over an older one.             |

- `file` is `"layout"` or `"snippet"`: `layout.json` and `snippet.scd`. Any other name is an error.
- Errors are `String`, with the path first, as in `config.rs:51`.
- The page parses the layout. If `parseLayout` throws, the page calls `set_store_aside`, shows the error in an `Alert`, and starts from the default layout.
- `createSaver` sends one write at a time and keeps only the latest text that waits. Its delay is 300 ms. The page has one saver for each file, at module level. If the user leaves the edit mode, it flushes the saver of the layout. On `visibilitychange` it flushes both. A quit of the app can still lose the last 300 ms: the page gets no event that it can answer in time.

### The widgets

- `plugins/displays`: the widget `scope`. Its fields are the five arguments of `Server:scope`: `numChannels` (optional number), `index`, `bufsize`, `zoom` (numbers), `rate` (select `audio`, `control`). Defaults: `numChannels: null`, `index: 0`, `bufsize: 4096`, `zoom: 1`, `rate: "audio"`, the defaults of `DisplaysScope.sc:18-20`. The component turns `null` into no value before `scopeParams` (`Scope.tsx:122`), so `Server:scope` still chooses the channels.
- `plugins/controls`: the widgets `knob`, `fader` and `rocker-switch`. Fields: `variable`, `label` (text), `minval`, `maxval`, `step` (optional numbers), `warp` (select), `units` (text). The fader adds `orientation` (select). The rocker switch has `variable` and `label` only, reads a value above 0 as on, and writes 1 and 0.
- If `minval` and `maxval` both hold a number, the range is explicit. Else the range comes from sclang (step 6). In step 5 it is 0 to 1, linear.
- `useVariable(name)` in `plugins/controls/src/variable.ts` follows the 7 steps of the flow in the Claude Doc. It releases no handle. When a `put` answers -32002, the handle of the environment is gone: it asks `roots` again and writes once more.
- The page alone of `controls` renders a fader on `freq`, a knob on `pan` and a rocker switch on `gate`, with explicit props.
- Known limit, for the docs: an `Environment.push` can come from the stdin of sclang or from SC IDE. After it, a widget reads the new environment and writes the old one, until the page connects again.

## Tests

Each test comes before its code. Names state the outcome. A `.tsx` test file has a PascalCase name (rslint), so a hook is tested through its component.

| Step | Test                                                                                                 | File                                                                                       | Bug that it catches                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `the manifest holds the fields and the default props of each widget`                                 | `packages/sclang-rpc-cli/test/library.test.ts`                                             | `widgetModule` reads only `slot`, `title` and `component` (`widgets.ts:69`): the fields never reach the manifest.                               |
| 1    | `refuses a widget with a field or a default prop named id or layout`                                 | same                                                                                       | A prop `id` replaces the id of the node: two nodes share one React key and one selection.                                                       |
| 1    | `refuses a manifest whose field has an unknown type`                                                 | `src/plugins/manifest.test.ts`                                                             | A manifest edited by hand reaches the inspector. At the selection of the widget, the inspector throws.                                          |
| 1    | `a widget receives its default props`                                                                | `src/plugins/PluginSlot.test.tsx`                                                          | The app renders `<Loaded />` with no props (`PluginSlot.tsx:65`).                                                                               |
| 1    | two `@ts-expect-error` lines: a default of the wrong type, a field whose name is no prop             | `packages/sclang-rpc-cli/test/widget.typecheck.ts`, compiled by the `check` of the package | A loose generic in `defineWidget` accepts a string default for a number prop.                                                                   |
| 2    | `move refuses a container inside its own subtree`                                                    | `src/layout/model.test.ts`                                                                 | A Grid dropped on its own child detaches the subtree: the nodes leave the tree and the file.                                                    |
| 2    | `a move to a later index of the same zone lands at the index asked`                                  | same                                                                                       | The removal shifts the indices: the node lands one place late.                                                                                  |
| 2    | `refuses a layout with a duplicate id`                                                               | same                                                                                       | After a hand edit, a selection or a move acts on the wrong node.                                                                                |
| 2    | `a node of an unknown type keeps its data through a save`                                            | `src/layout/LayoutView.test.tsx`                                                           | With a plugin gone, a save drops its nodes: the plugin comes back and the layout does not.                                                      |
| 2    | `two nodes of the same widget render two instances`                                                  | same                                                                                       | The key `<plugin>/<widget>` of today (`PluginSlot.tsx:88`) merges two knobs.                                                                    |
| 2    | `a widget that threw renders again after its props change`                                           | same                                                                                       | The error boundary keeps its error: the user fixes the field and the widget stays broken.                                                       |
| 2    | `a save that waits takes the latest text, after the save in flight`                                  | `src/layout/store.test.ts`                                                                 | Two writes overlap, and the older text lands last.                                                                                              |
| 2    | `a layout that does not parse is set aside before the default layout loads`                          | same                                                                                       | The first save writes over a file with a typo: the layout of the user is lost.                                                                  |
| 2    | `load gives none for a missing file`                                                                 | `src-tauri/src/store.rs`                                                                   | The first start of a new app shows an error where the default layout goes.                                                                      |
| 2    | `set aside renames the file, and the next load gives none`                                           | same                                                                                       | The broken file stays in place, and the page sets it aside at every start.                                                                      |
| 2    | `refuses a file name outside the store`                                                              | same                                                                                       | A page asks for `../config`, and the command writes over `config.json`.                                                                         |
| 3    | `the insertion index follows x in a row zone and y in a column zone`                                 | `src/layout/edit/insertion.test.ts`                                                        | An index on y in a Flex row is always 0 or the last.                                                                                            |
| 3    | `the insertion index in a grid counts the rows above the pointer`                                    | same                                                                                       | In a Grid of two rows, a pointer over the second row gives an index in the first.                                                               |
| 3    | `a canceled drag leaves the layout unchanged`                                                        | `src/layout/edit/drop.test.ts`                                                             | `onDragEnd` also fires after Escape: the element lands in the last zone it crossed.                                                             |
| 3    | `a palette drop inserts a node with its own copy of the default props`                               | same                                                                                       | Two knobs share one props object: an edit of one changes the other.                                                                             |
| 3    | `leaving the edit mode saves a change that waits`                                                    | `src/layout/LayoutPanel.test.tsx`                                                          | The user quits at once, and the delay of the saver loses the last drop.                                                                         |
| 4    | `the layout group shows the spans under a Grid and grow under a Flex`                                | `src/layout/inspector/Inspector.test.tsx`                                                  | `grow` shows under a Grid: the user sets it and nothing moves.                                                                                  |
| 4    | `the variable field keeps a name that sclang does not declare`                                       | same                                                                                       | After a restart sclang declares nothing: a field that takes only listed names clears the saved names.                                           |
| 4    | `an empty number field keeps the last valid value`                                                   | same                                                                                       | `NaN` enters the props: `repeat(NaN, 1fr)` collapses the Grid, and the file saves `null`.                                                       |
| 4    | `clearing an optional number field gives null`                                                       | same                                                                                       | `minval` keeps its old number, and the user cannot go back to the spec of sclang.                                                               |
| 4    | `a radio field with the options true and false gives a boolean`                                      | same                                                                                       | The value of a `ToggleGroup` is a string: `"false"` reads as true in the widget.                                                                |
| 5    | `follows a variable declared after the widget mounts`                                                | `plugins/controls/src/Knob.test.tsx`                                                       | After a restart the layout comes back before the code runs: a widget that takes the first nil for an error stays disabled.                      |
| 5    | `reads a Bus with getSynchronous`                                                                    | same                                                                                       | Without a selector the state of a Bus is the Bus: `~freq.set(220)` moves the sound and not the knob.                                            |
| 5    | `goes back to the number when a number replaces the Bus`                                             | same                                                                                       | `~freq = 220` once gave `'getSynchronous' not understood` and a dead slider (`plans/state-sharing.md`).                                         |
| 5    | `ends the subscription when the variable name changes`                                               | same                                                                                       | Each edit of the field leaves a `SkipJack` in sclang until the next `hello`.                                                                    |
| 5    | `writes again after the handle of the environment is gone`                                           | same                                                                                       | Another part of the page releases the handle of `currentEnvironment`: every later `put` fails with -32002, and the knob is dead until a reload. |
| 5    | `the exp warp maps 0.5 of 20 to 20000 to 632.4555`                                                   | `plugins/controls/src/spec.test.ts`                                                        | A formula that differs from `ExponentialWarp`. The value comes from sclang.                                                                     |
| 5    | `a number variable takes the value through put`                                                      | `plugins/controls/test/variable.test.ts`, real sclang                                      | `set` on a Float fails: the knob moves and `~cutoff` stays.                                                                                     |
| 5    | `scsynth starts with no inputs and no outputs`                                                       | `plugins/controls/test/server.test.ts`, real sclang                                        | Test 4 of `synth.test.ts` today, without `ControlsSine`: the tests play aloud (PR #58).                                                         |
| 6    | `a variable named freq gets 20 to 20000 exp without fields`                                          | `plugins/controls/test/variable.test.ts`, real sclang                                      | The knob of `~freq` runs 0 to 1: the first touch takes 440 Hz below 1 Hz.                                                                       |
| 6    | `a variable without a spec gets the guess of EnvirGui`                                               | same                                                                                       | `Spec.specs` has no `cutoff` (measured): without `Spec.guess` the knob of `~cutoff = 800` runs 0 to 1.                                          |
| 6    | `each warp maps like its ControlSpec`, with `lin`, `exp`, `amp`, `db`, `sin`, `cos` and a curve of 4 | same                                                                                       | A warp written again in TypeScript differs from the one of sclang. The minval of `db` is -inf, which `inspect` gives as a string.               |

Three bugs have no unit test, because happy-dom does no hit testing and does not apply `inert`. They are checks in the smoke of the driver of run-sc-app, in headless Chrome (step 3):

- `a drag from the palette to the canvas adds a node`: the drag never starts, or the drop lands nowhere.
- `a drop on a Grid inside a Section lands in the Grid`: the Section also holds the pointer and takes the element.
- `in edit mode the point at the center of a control hits its frame, not the widget`: a drag that starts on a knob also turns it, and writes the variable. The check reads `document.elementFromPoint`. A press proves nothing: under the fake sclang of the smoke the controls are disabled in both modes. It needs a plugin, so it sits with the plugin checks of `driver.ts:857`.

The first two need only the elements of the app, so they run without `SC_APP_PLUGINS_DIR`.

Tests that leave:

- Tests 1 to 3 of `plugins/controls/test/synth.test.ts`: they test the sine of `ControlsSine`.
- `scale.test.ts`: its cases move to `spec.test.ts`, or go with `panText`.
- `PluginSlot.test.tsx`, in step 2: its two cases move to `LayoutView.test.tsx`.

## Docs

Each step updates in its own commit what it changes:

- `docs/plugins.md`: The packages (:17, the parts of `ui-components`), `plugin.config.ts` (:22), the manifest (:68), Loading (:137) and Isolation (:164, `data-plugin`). Also The plugin controls (:270, with the known limit of the binding), The plugin displays (:288) and Write a plugin (:241).
- `docs/app.md`: Start, Configuration (the files of the folder), The page (:70, `PluginSlot`). A new section for the layout: the modes, the file, the elements.
- `docs/architecture.md` (:10, :15, :24), `docs/development.md` (:49, :70, :74), `packages/sclang-rpc-cli/README.md` (:13, :86).
- `packages/ui-components/README.md`: the table of our own parts (:39-45), the copies exported as they are (:49), what each item brings (:58), the hand fixes (:60).
- `CLAUDE.md`: Where things are (Plugins, Configuration of a plugin, Shared UI, a new line for the layout and one for the store).
- `.claude/skills/run-sc-app/SKILL.md` and `driver.ts`: the selectors of the panel, a new flow for the layout editor, and every flow that relies on `ControlsSine`. Those flows are Plugin in the browser (:113), Plugins in the page of the app (:163, with :193 and :199) and The built page (:202). The human path (:318), the gotcha at :346 and line :150 name the class too.
- `plans/roadmap.md`: decision 8 and phase 4, and the open question of line 84.

## Workflow

- Work in a git worktree: other Claude sessions have their working directory in the checkout (measured: two processes). From the checkout: `git fetch`, then `git worktree add <scratchpad>/layout-editor -b feat/layout-editor origin/main`. The checkout itself stays on `main`.
- In the worktree, before the first check: `yarn install --immutable`, `yarn plugins:install --immutable`, `yarn build:packages`. If a step changes a dependency, a later `yarn plugins:install` runs without the flag.
- Every cargo run and every `git commit` gets `CARGO_TARGET_DIR=/Users/nick/Projects/sc-app4/src-tauri/target` in the same command: the hook runs clippy, and a shell call keeps no variable. Without it the hook builds a new target folder. The one of the checkout holds 9.5 GB.
- A `nick-rules:coder` agent implements each step from its section of `plans/layout-editor.md`. A fix of a step goes to the same agent, through SendMessage. I read the diff of each step and the output of its checks, then I commit. No analyst runs after a coder.
- A commit runs the hook `yarn check`, about 16 s. It builds the packages again, which stops a running dev server: no commit during a flow.
- The smoke of the driver runs on a port and folders of its own: `SC_APP_PORT=1430` (or another free port), `--out <scratchpad>/run`, and a plugins folder under the scratchpad that links the `dist/lib` of each plugin of the worktree. On the default port the driver tests whatever serves 1420, which can be the checkout of another session. The `appdir/plugins` of the checkout holds libraries of contract 11, which the page of this branch refuses.
- Before each compile or heavy run: `ps` for another one, and `memory_pressure -Q`. Time it with `/usr/bin/time -l`, and add wall time, max RSS and jobs to the memory note of the build timings.
- A measurement that contradicts this plan: apply the fallback that the step names. Without one, stop the step, keep the commits done, and report.

## Step 0: the plans

- `plans/layout-editor.md`: this plan.
- `plans/roadmap.md`: decision 8 becomes "our own editor on dnd-kit". Phase 4 points to the new plan. The open question about the file of the layout closes.
- Right after the approval, outside the repository: in the Claude Doc, set the choices of points 1 to 14 to "Proposta" and of point 15 to "Alternativa". Replace its sentence about one branch per step. Update the memory note of the layout docs.

Commit: `Plan the layout editor`. Checks: `yarn check`.

## Step 1: contract 12

1. Tests of step 1 in the table. Existing tests that change with them:
   - `library.test.ts`: the fixture at :41-49 gains `fields` and `defaultProps`, and the manifest assertion at :234-246 loses `slot`. The fixtures stay plain objects: a temporary folder has no `node_modules`, so it cannot import `defineWidget`. The other fixtures (:277, :322, :335, :348, and `cli.test.ts:30`) can keep `slot`, which `widgetModule` no longer reads.
   - `manifest.test.ts:25-40`: the base manifest and its expected widget take `{ title, fields, defaultProps }`.
   - `PluginSlot.test.tsx:15-21`, :42, :52, :54: no `slot`.
   - `widget.typecheck.ts` follows `packages/sclang-rpc/test/client.typecheck.ts`: no JSX (the tsconfig of the package has no `jsx`), exported declarations (`noUnusedLocals`), and a description on each `@ts-expect-error`.
2. `plugin.ts` as above. In `widgets.ts`, `WidgetModule` is `{ id, title, fields, defaultProps, module }`. Before `importsOf`, `widgetModule` makes three checks: `fields` is a record of `isWidgetField`, no field and no default prop has a reserved name, and `defaultProps` is a JSON record. Messages follow `the … of the widget <id> must …`. `rsbuild/library.ts:118-124` writes the three members.
3. `src/plugins/manifest.ts`: the guard and `checkManifest` take `{ title, fields, defaultProps }`. `load.ts`: `LoadedPlugin.widgets` gets a type of the app, the manifest widget plus `component`. `PluginSlot.tsx` and `index.tsx:79` lose `slot`, and the slot renders `<Loaded {...widget.defaultProps} />`.
4. `src-tauri/src/plugins.rs`: `SDK_VERSION` 12, and the doc comment at :39-43.
5. The three `plugin.config.ts` lose `slot`. `displays` declares the fields of the Scope with `defineWidget`. The ids of the widgets stay until step 2.
6. Docs.

Commit: `Give the widgets fields and default props, in contract 12`. Checks: `yarn check`, `yarn test`, `cargo test`, `yarn build`, and the smoke of the driver, with and without plugins.

## Step 2: the layout, its view and its files

1. Tests of step 2 in the table. First measure whether a `.test.tsx` under `src/` type-checks with `node:assert/strict`: `tsconfig.app.json` compiles it without the Node types. If it does not, a `.test.tsx` asserts with the queries of Testing Library, as `PluginSlot.test.tsx` does, and the assertions on values go in `.test.ts` files.
2. `model.ts`, `elements*`, `registry.ts`, `LayoutView.tsx`, `store.ts`, `LayoutPanel.tsx`, `layout.css`. `PluginSlot.tsx` and its test go. `src/plugins/index.tsx` renders the panel of the layout after the failures of the plugins.
3. `store.rs` and the three commands. Clippy runs with `-D warnings` and the restriction lints of `Cargo.toml:45-95`: no `unwrap`, a reason on every `expect(...)` attribute, `needless_pass_by_value` on the `String` arguments of a command. Tests use `test_support::TempDir::new`, with a name of its own each.
4. The snippet:
   - `src/editor/document.ts` awaits the saved text and creates the model with it, else with `INITIAL_CODE`. The one listener of the model and the one saver of the snippet sit there, at module level, beside `documentModel`: an effect of `CodeEditor.tsx` runs again on a Fast Refresh, and two savers write at once.
   - `src/lsp.ts:18-46` awaits `documentModel` before `languageClient.start()`. Today the model exists as soon as Monaco is ready. If it comes after `document.setCurrent`, sclang answers `no such document` (`Objects.sc:49`), and the client stops for the whole page.
5. Widget ids: `displays.scope` becomes `scope`, `template.widget` becomes `widget`. `driver.ts:862-878` and the skill follow: the isolation check runs on `[data-widget*="/"]`, and takes the plugin id before the slash.
6. Docs.

Commit: `Render the panel from a layout, saved with the text of the editor`. Checks: `yarn check`, `yarn test`, `cargo test`, the smoke of the driver, with and without plugins.

## Step 3: the edit mode

1. Add `"@dnd-kit/react": "0.5.3"` to the dependencies of the root. Then read `yarn.lock`: `@preact/signals-core` must resolve to 1.14.5 or older, because 1.15.0 is from 2026-12-10. Read the type declarations of the installed `@dnd-kit/react`, `@dnd-kit/dom` and `@dnd-kit/abstract` before any code: this plan knows the API only from the docs.
2. Measure in headless Chrome, with a throwaway page of the dev server, before the real code:
   - Nested droppables, three deep, each with `collisionDetector: pointerIntersection` and `collisionPriority` equal to its depth: does `operation.target` name the deepest zone under the pointer? Fallback: choose the zone with a pure function over the rectangles of `[data-zone]` elements, with a test `the deepest zone under the pointer takes the drop`.
   - A draggable inside a draggable: does a press on the child drag only the child? Fallback: each frame drags by a handle, its tag, shown on hover and on selection.
   - Does the drag operation give the pointer position? Fallback: a `pointermove` listener on the document while a drag runs.
     Write the three results in the Done section of `plans/layout-editor.md`.
3. Tests of step 3 in the table, then the three driver checks, added to the smoke of `driver.ts`. The driver has `drag X1 Y1 X2 Y2` and `eval`: an `eval` gives the rectangles and clicks the mode switch. `drag` releases right after its last move (`driver.ts:570-586`): give it a hold before the release, so that the library sees the last target.
4. `ui-components`: the shadcn item `tabs`. Our design components, each in `src/design/<kebab>/<Pascal>.tsx` with `data-slot`: `PaletteItem`, `DropZone`, `InsertionLine`, `SelectionFrame`. They take `ref` as a plain prop, as `ZoomFrame.tsx:102` does, pass the other props on, and hold no drag logic.
   - `DropZone` is `position: relative`, with the `active` and `empty` states. Its hint and the `InsertionLine` are `position: absolute`: a normal child of a Grid zone takes a cell. The app computes where the line goes and passes it as a style.
   - `SelectionFrame` draws the outline, the tag and an action that it takes as a prop, next to its `children`. The app puts `inert` only on the children: an inert frame disables its own Delete button.
   - The rules of the package README for every item of steps 3 and 4:
     - Run `shadcn add` with `--dry-run` first: the CLI asks before it writes over a file, and no terminal answers. Never pass `--overwrite`.
     - `installed.json` gets a row for the item and for each item that it brings: `test/installed.test.ts` fails without it.
     - Each copy that the page uses gets a root export: `tabs`, and `ScrollArea`, which exists.
     - Each export gets a demo in `example/demos/`.
     - Each hand fix of a copy under `exactOptionalPropertyTypes` goes into the list of README:60.
   - If an item adds a package to `packages/ui-components/package.json`, run `yarn plugins:install` and commit the lockfile of each plugin. The items of this plan add none (read in the registry on 2026-12-11).
5. `src/layout/edit/`:
   - The mode switch is the `ToggleGroup` that exists. A press on the pressed item gives an empty array: keep the mode then, as `example/App.tsx:77-83` keeps its scheme.
   - The palette lists the elements, then one group per plugin.
   - A press on a frame selects it. If no input has the focus, Delete or Backspace removes the selection. So does the Delete button of the frame.
   - The content of the frame of a plugin widget is `inert`. The frame of an element is not: its zones take drops.
   - A zone refuses a drag of one of its own ancestors. Each change by the user goes to the saver.
   - The flow of a zone gives the insertion index: `column` for the root and a Section, the direction of a Flex, `grid` for a Grid. In a grid, the nodes of the rows above the pointer come before it.
6. Docs, and the new flow of the skill.

Commit: `Add the edit mode of the layout: palette, zones, drag and drop`. Checks: `yarn check`, `yarn test`, the smoke of the driver.

## Step 4: the inspector

1. Tests of step 4 in the table.
2. `ui-components`, under the rules of step 3 item 4:
   - The shadcn items `field` (it brings `label` and `separator`) and `select`, and a root export of `Input`, which exists.
   - A design component of our own for the variable field, `src/design/autocomplete/Autocomplete.tsx`, on `@base-ui/react/autocomplete`, as `LogView.tsx` builds on the scroll area of Base UI. Its value is the text of the input, and each suggestion shows a value and a detail.
3. `inspector/`:
   - The form follows the order of `fields`, and a label is `field.label` or the name.
   - A `select` is the `Select` item and a `radio` is the `ToggleGroup`. Both work on the index of the option and give `options[i].value`.
   - The Layout group depends on the type of the parent. A selection opens the Configure tab.
   - `variables.ts` asks `roots`, then `inspect` of `currentEnvironment`. It releases nothing. A failure shows under the field, not in the console: the smoke of the driver fails on a console warning, and its fake sclang answers `roots` with null (`driver.ts:113`).
4. Docs.

Commit: `Add the inspector of the selected element`. Checks: `yarn check`, `yarn test`, the smoke of the driver.

## Step 5: generic controls

1. Tests of step 5 in the table. `plugins/controls` gets `happy-dom`, `@testing-library/react` and `@testing-library/dom` in the versions of `plugins/displays`: Yarn installs no peer. Its unit project runs in happy-dom. The fake service follows `Scope.test.tsx:39-57`. The knob is an `<input type="range">` with the role `slider`.
2. `variable.ts`, `spec.ts`, `Knob.tsx`, `Fader.tsx`, `RockerSwitch.tsx`, and the new `plugin.config.ts`. Each widget imports its control under another name, such as `import { Knob as KnobControl } from "ui-components"`: its own default export has the same name. Reuse `once-per-frame.ts` and `Control.module.css`. `Freq.tsx`, `Pan.tsx`, `Gate.tsx`, `control-bus.ts`, `scale.ts` and `sclang/classes/ControlsSine.sc` go, and so does `includePaths`.
3. Notes of a widget, in the style of today: `waiting for sclang`, `no variable`, `~cutoff is nil`, `~cutoff holds a Function`, and the error of a failed request.
4. `test/harness.ts` boots the server as the one of `displays` does (`displays/test/harness.ts:150-158`), and loses `--include-path <ROOT>/sclang`. The fixture `ControlsTestServer.sc` stays.
5. `src/editor/document.ts`: `INITIAL_CODE` keeps its lines, which the smoke of the driver clicks by text, and gains a last region: the SynthDef of the sine, the three control busses in `~freq`, `~pan` and `~gate`, and the synth, inside `s.waitForBoot`.
6. The page alone, the docs, and the flows of the skill that the Docs section lists. Each of those flows now sends that region to the stdin of sclang first.

Commit: `Bind the controls to any variable: knob, fader, rocker switch`. Checks: `yarn check`, `yarn test`, `yarn test:sclang`, the smoke of the driver, and the flow "Plugins in the page of the app, with the real sclang": the region runs, a fader bound to `freq` in the inspector reads 440, and `~freq.set(220)` moves it.

## Step 6: the spec of sclang

1. Tests of step 6 in the table. The real sclang is the oracle: each test compares the mapping of the widget with `spec.map` at several positions.
2. `plugins/controls/src/spec-lookup.ts`: `perform` of `specs` on the class `Spec`, then `at` with the name. If `at` gives nil, `perform` of `guess` on `Spec` with the name and the value. An `inspect` reads `minval`, `maxval`, `warp`, `step` and `units`. The lookup runs once for each name, at the first number that the variable holds. It releases nothing: the widgets of one name share the handles of `Spec.specs` and of the spec.
   - A Float `ref` without a `value` is inf, -inf or nan (`Objects.sc:94`): read it from `ref.string`.
   - The `warp` child gives a class name. For a `CurveWarp`, a second `inspect`, of the warp, reads its `curve`.
3. `spec.ts` gains the warps `amp`, `db`, `sin`, `cos` and the curve, from `Spec.sc:301-381`. A warp class that it does not know disables the control, and the note names the class: a guess at the mapping is behavior of our own.
4. Docs.

Commit: `Read the range of a control from the specs of sclang, as EnvirGui`. Checks: `yarn check`, `yarn test`, `yarn test:sclang`.

## Step 7: review and pull request

1. A `nick-rules:reviewer` agent reviews the range `origin/main..feat/layout-editor`. Real findings get one commit, `Fix what the review of the layout editor found`.
2. If no sc-app window exists and the ports 1420, 57120 and 57131 are free, one start of the real app without input. Copy `appdir/config/config.json` from the checkout, and write a broken `layout.json` beside it. `app.sh start`, wait up to 30 s for `layout.invalid.json`, then `app.sh stop`. The rename proves `load_store` and `set_store_aside` through Tauri. No sound: `ControlsSine` is gone. If the ports are busy, or the file does not appear, skip it and say so: no debugging with the window.
3. The Done section of `plans/layout-editor.md`: the measured results, and what changed against the text above.
4. `git push -u origin feat/layout-editor`, then a pull request to `main`. Nobody merges it. Its description lists two manual checks for the user, in the real window: a drag from the palette to the canvas, and an edit of the layout and of the text that survives a restart.

## Verification, in short

- At every commit: `yarn check` (the hook), `yarn test`, and `cargo test` in `src-tauri`.
- With the real sclang, at steps 5 and 6: `yarn test:sclang`.
- In headless Chrome, at every step: the smoke of `.claude/skills/run-sc-app/driver.ts` on its own port, with and without plugins, with the three new checks from step 3.
- End to end, at step 5, in headless Chrome with the real sclang: the region of the first text runs, a fader bound to `freq` in the inspector reads 440, and the sound follows the fader.
- In the real app: one start without input at step 7. The drag in WKWebView and the save through Tauri stay unproven until the user runs the two manual checks of the pull request.

## Done

The branch `feat/layout-editor` holds the commits of steps 0 to 6 and one commit of review fixes, all of 2026-12-11.

### Step 1

- `Widget` wraps `fields` and `defaultProps` in `NoInfer`. Without it, tsc took `Props` from the defaults, and refused a field on a prop that has no default.
- The erased widget of `PluginConfig.widgets` is `PluginWidget`. Its `defaultProps` has the type `object`: an index signature refuses `interface ScopeProps`.
- The widget of `plugins/template` has no `defineWidget`. For such a widget, tsc no longer checks that the module exports a component.
- Trap: `yarn check` runs rslint before it builds the packages, and rslint reads the types of the packages from their `dist`. After a change of an export of a package, `yarn build:packages` comes first.

### Step 2

- Measured: a `.test.tsx` under `src/` type-checks with `node:assert/strict`, so the fallback of the step was not needed.
- `Slot` takes one more prop, `itemStyle`, which turns the `props.layout` of a child into the style of its node element.
- The types of the registry sit in `LayoutView.tsx`. In `registry.ts` they made a cycle of imports with the elements.
- `move` takes the index in the zone as it is before the move. A drop computes its index on the nodes that the page shows.
- Clippy's `needless_pass_by_value` fired on the `State` of each command, not on its text arguments, which are `&str`.

### Step 3

The three measurements ran on 2026-12-11 in headless Chrome. A throwaway page on a dev server of its own used `@dnd-kit/react` 0.5.3, and the `drag` of the driver moved the pointer. The page held a draggable item, three droppables nested three deep, and a draggable inside a draggable. It logged the events of `DragDropProvider`. No measurement needs its fallback.

- Nested droppables. Each droppable had `collisionDetector: pointerIntersection` and a `collisionPriority` equal to its depth. A drop on the third zone gave the third zone as `operation.target`. A drop on the second zone, outside the third, gave the second zone. A drop on the first zone alone gave the first zone, and a drop outside every zone gave no target. A hold of 0 ms and a hold of 150 ms before the release gave the same targets. `pointerIntersection` gives each collision the priority `High`, and `computeCollisions` of `@dnd-kit/abstract` puts the `collisionPriority` of the droppable in its place.
- A draggable inside a draggable. In 20 drags, a press on the inner draggable dragged the inner one only. A press on the outer one, outside the inner one, dragged the outer one. The `PointerSensor` marks the `pointerdown` event, and the listener of the outer draggable skips a marked event (`isCapturedBySensor`). Two runs dragged the outer draggable. In both, a drop before them, near the bottom edge of the window, made the `AutoScroller` scroll the page by 53 px during the hold. The next presses then landed on the outer draggable.
- The pointer position. At `dragend`, `operation.position.current` was the point of the release, `{ x: 488, y: 208 }`: the `clientX` and the `clientY` of the last move. In a `dragmove` event, `operation.position.current` was one move behind the pointer.

`pointerIntersection` comes from `@dnd-kit/collision`, which `@dnd-kit/react` brings. rslint refuses the import of a package that `package.json` does not list (`import/no-extraneous-dependencies`). So the root also lists `@dnd-kit/collision` 0.5.3, which adds no package to `yarn.lock`.

### Step 4

- A selection opens the Configure tab. So the edit mode shows two Delete buttons, one in the tag of the frame and one in the inspector. The test `leaving the edit mode saves a change that waits` in `LayoutPanel.test.tsx` now takes the first of them.
- The list of the variables loads at each opening of the suggestions, not at the selection. So a variable that the code declares after the selection shows at the next opening.
- `listVariables` reads the first page of `inspect`: 100 variables, in the order of their names.
- `Autocomplete` also takes `aria-label`, for an input without a visible label, such as the one of its demo.
- Measured in headless Chrome: on the trigger of a Select, the `drag` of the driver picks the item under the pointer at its release, and the list closes. A focus and `ArrowDown` open the list.
- `elements/Flex.tsx` of step 2 read `grow` as a number, and the inspector writes `true` or `false`. The Flex now reads a boolean, as the layout of Puck does: `grow` true gives `flex: 1 1 0`, and any other value gives no flex style. The test `a child of a Flex with grow takes the free space` covers it.

### Step 5

- The tests came first. The red runs: the 5 tests of `Knob.test.tsx` and the test of `spec.test.ts` failed on their missing modules. `server.test.ts` failed with the old `test/harness.ts`, once `ControlsSine` was gone: `no sine of ControlsSine within 30000 ms`.
- Each test of `Knob.test.tsx` failed once on a mutation of `variable.ts` that brings its bug back, and the other tests passed. A nil that ends the follow failed `follows a variable declared after the widget mounts`. A Bus read like any other class failed `reads a Bus with getSynchronous`. It also failed the test of the Bus replaced by a number, which needs a Bus first. A subscription of `getSynchronous` that stays failed `goes back to the number when a number replaces the Bus`. No `unsubscribe` at cleanup failed `ends the subscription when the variable name changes`. No new `roots` after -32002 failed `writes again after the handle of the environment is gone`.
- With the real sclang, a `writeVariable` that sends `set` for a number failed `a number variable takes the value through put` with `Message 'set' not understood`.
- Measured in sclang 3.14.1: `\freq.asSpec.map(0.5)` gives 632.45553203367581, and `ControlSpec(0, 1, \lin, 0.25).map(0.4)` gives 0.5.
- `writeVariable(sclang, binding, value)` takes the name, the kind of write and the handle of the environment in one object, and gives the handle that the write used. rslint refuses five parameters (`max-params`) and a write to a property of a parameter (`no-param-reassign`). So the hook keeps the handle that the last write gave.
- Without both `minval` and `maxval`, the range is 0 to 1, linear, whatever the field `warp` says: an `exp` warp from 0 has no values. The field `step` still rounds.
- The readout shows the value of the variable, rounded to 0.001 as the number box of an `EZSlider`. A value outside the range puts the control at an end, and the readout still shows the value.
- A bound control shows no note. When the control takes no input, or after an error, it shows the notes of the plan. A class name that starts with a vowel takes `an`, as `Object:printOn` writes it.
- The rocker switch writes 1 and 0 as Floats, as the knob and the fader write their values.
- `scale.test.ts` left with `scale.ts`. Its case of the exponential scale is the test of `spec.test.ts`, and its case of `panText` went with `panText`.
- The doc comments of `packages/sclang-rpc-cli/src/plugin.ts` and `src/plugins/load.ts` named `Freq.tsx` and `controls.freq` as examples. They now name `Knob.tsx` and `controls/knob`.
- The expose of `rocker-switch` is the file `__federation_expose_rocker_switch.<hash>.js`: Module Federation writes `_` in place of the dash. The remote entry of `controls` is still 124 KB.
- The flow "Plugins in the page of the app" boots the server and checks scsynth on the stdin of sclang. Then it evaluates the region in the editor, with Cmd+Enter. The plan says that the flows send the region to the stdin of sclang. The flows of the page alone do, because that page has no editor.
- The flow ran on 2026-12-11, on ports of its own: sclang on 57160, the test server on 57170, the bridge on 57141, the page on 1431. scsynth ran with `-i 0 -o 0`. In the inspector, the fader took `freq`, 20, 20000, `exp` and `Hz`, and read `440 Hz`, at the position 0.447. `~freq.set(220)` on the stdin of sclang moved it to `220 Hz`, at 0.347. The knob took `cutoff` after `~cutoff = 800`, with 20, 20000 and `exp`, and read `800`, at 0.534. Ten ArrowUp keys took it to 0.544, and sclang then held 857.09704079488 in `~cutoff`, a Float.
- A `ps | grep "scsynth -u 57170 "` finds the `grep` itself. The first check of scsynth in the skill ended its wait before the boot, then stopped the flow, on the safe side. The skill now uses `pgrep`.
- The flows "Plugin in the browser" and "The built page" did not run: their ports come from `bridge.config.json`, 57120 and 57131, which other sessions use. Their texts come from the code and from the texts that the flow of the page of the app measured.

### Step 6

- The red run: the three tests of step 6 failed on the missing module `src/spec-lookup.ts`.
- Each test failed once on a mutation that brings its bug back. A lookup that always guesses failed `a variable named freq gets 20 to 20000 exp without fields`. A lookup that asks `at` in place of `guess` failed `a variable without a spec gets the guess of EnvirGui`. `-inf` read as NaN failed `each warp maps like its ControlSpec`, and so did a `cos` warp with the formula of `sin`. A `FaderWarp` that tests `> 0` in place of `>= 0` passed: the two differ only for an empty range, where both give `minval`.
- No test of step 6 needs a booted server. None boots one.
- `ControlSpec:unmap` clips the value to the range, then unmaps it: `warp.unmap(value.round(step).clip(clipLo, clipHi))`. The `unmap` of step 5 clipped the position. The two differ for a value that the warp cannot take: with `exp`, a negative value gave NaN in step 5, and gives 0 now, as in sclang.
- `isPositive` of sclang is `>= 0` (`SimpleNumber.sc:53`). It chooses the branch of `FaderWarp` and `DbFaderWarp`. `DbFaderWarp:map` tests the range of the amplitudes, and its `unmap` tests the range of the decibels.
- The hook `useControlRange` sits in `src/spec-lookup.ts`, beside `lookupSpec`. The knob and the fader call it. The rocker switch has no range, and looks up nothing.
- A follow-up moved the lookup from each widget to the page. Before it, each mount of a widget whose name has no spec in `Spec.specs` called `Spec.guess` again, with the value of that moment. A switch between Run and Edit mounts every widget again. So a knob on `~cutoff = 800` that the user turned to 16000 came back with the range 800 to 320000. Now a cache of `src/spec-lookup.ts` keeps one lookup for each name, for each service. When `onReady` reports false, the cache forgets every lookup: a recompile makes `Spec.specs` again. A failed lookup leaves it.
- `Spec.guess` gives the units `\guess`, a mark of the guess and no unit. A follow-up made a guessed spec give no units, so the readout shows `800`, not `800 guess`. A spec from `Spec.specs` keeps its units, such as `Hz`.
- The tests of `Knob.test.tsx` give the knob an explicit range of 0 to 1. Without one, the knob asks sclang for its spec with `perform`, which their fake sclang does not answer.
- The flow ran on 2026-12-11 on ports of its own: sclang on 57160, the test server on 57170, the bridge on 57141, the page on 1431. scsynth ran with `-i 0 -o 0` before the region ran in the editor. The fader on `freq`, with empty range fields, read `440 Hz` at the position 0.447. After `~cutoff = 800`, the knob on `cutoff` read `800 guess` at 0.5. Home and End on it put 40.0 and 16000.0 in `~cutoff`.
- Measured with a client of its own on the same sclang: a `put` of -Infinity sends `{ "float": null }`, and sclang answers `Message 'asFloat' not understood`. `~db = -inf` gives a Float `ObjectRef` without `value`. So a control on `\db` fails at the bottom of its travel, and a variable at -inf reads as a Float. `docs/plugins.md` names this limit. A fix needs a tag for the infinities in the quark, which this branch does not change.
- In the flow, a `drag` of the driver on the frame of the fader did not return. A follow-up found the cause, in the section below.

### Step 6, follow-ups

- The test `a variable without a spec gets the guess of EnvirGui` now also asserts that a guessed spec gives no units. Its red run received `units: 'guess'`. When `lookupSpec` called `Spec.guess`, it now gives no units.
- The test `a knob that mounts again keeps the range of its first guess` is in `Knob.test.tsx`. It mounts a knob on `~cutoff` at 800, and unmounts it. Then it sets the variable to 16000, and mounts the knob again. Its fake sclang makes each guess from the value at the time of the request. The red run gave the position 0.5, the range 800 to 320000 of a new guess. With the cache of the page it gives 1, the top of the first guess.
- In the page of the app with the real sclang, the knob on `~cutoff = 800` read `800` at 0.5. End took it to `16000` at 1. After a switch to Edit and back, it still read `16000` at 1.
- The `drag` that did not return came again at the first try, on the same gestures, with the real sclang. Before the drag, no text was selected, the focus was on `body`, and the point of the drag hit the frame of the fader. So a native drag of text was not the cause, and the parts of `ui-components` keep their styles.
- A second client of the DevTools protocol, on the same headless Chrome, found the page of the driver `hidden`. Chrome had opened a second page, `chrome://settings/help`. In the gestures, an `eval` gave the focus to an input that did not exist, so the next `key Home` went to `body`.
- With the fake sclang, a `key Home` on `body` made the page `hidden`, and opened that tab, in 3 of 3 tries. In 2 of them a `drag` followed, and it did not return within 25 s. An event of the mouse waits for a frame, and a hidden page draws none. `key Meta+a` and `key Meta+z` opened no tab. The cause is in the flow and in headless Chrome, not in the app. The skill now has a gotcha for it.

### Step 7

A reviewer agent read the range `origin/main..808d7bd`, and found four defects. Each fix started with its test:

- A control on a Bus stayed dead after one failed `getSynchronous`: the failed request stayed in place, so the next Bus in the variable started no subscription. The test is `follows a Bus again after a failed getSynchronous`, in `Knob.test.tsx`.
- The page accepted a manifest with a field or a default prop named `id` or `layout`. One drop of that widget saved a node whose `props.layout` is no object, and the next start set the whole layout aside. The guard of `src/plugins/manifest.ts` now refuses those names. The test is `refuses a manifest whose widget has a field or a default prop named id or layout`.
- A file of the store that did not read was taken for a missing file, and the first change wrote over it. `openStore` in `src/layout/store.ts` replaces `loadLayout`, for the layout and for the snippet. A file that does not read goes aside, like a layout that does not parse. If it can be neither read nor set aside, the page does not save it until the window loads again. The tests are `a file that cannot be read is set aside before the default loads` and `a file that can be neither read nor set aside is not saved`.
- After a new connection of sclang, a mounted control kept its old spec, and a new control of the same name took another. If sclang stops answering, a control now drops its spec and the value that it showed. The test is `looks its spec up again after sclang connects again`.

The last checks, on the commit of the fixes:

| Check                              | Result                                                   | Wall time | Max RSS |
| ---------------------------------- | -------------------------------------------------------- | --------- | ------- |
| `yarn test`                        | 134 tests of the root, 10 of `controls`, 9 of `displays` | 8.5 s     | 716 MB  |
| `yarn test:sclang`                 | 38, 5 and 11 tests                                       | 59.7 s    | 711 MB  |
| `cargo test`                       | 26 tests                                                 | 11.8 s    | 593 MB  |
| `yarn build`                       | pass                                                     | 21.6 s    | 1108 MB |
| The smoke of the driver, port 1430 | 27 of 27                                                 |           |         |
| The smoke with the plugins         | 30 of 30                                                 |           |         |
| The hook `yarn check`              | pass                                                     | 23.5 s    | 1171 MB |

The real app started once, without input, with the ports 1420, 57120 and 57131 free:

- `appdir/config` of the worktree held a copy of `config.json` and a `layout.json` that is no JSON.
- `app.sh start` took 29 s, and the page connected. After it, the folder held `layout.invalid.json`, with the same text, and no `layout.json`. So `load_store` and `set_store_aside` work through Tauri.
- The log holds no panic and no error. No server booted, and nothing played.
- `app.sh shot` failed with `could not create image from window`, while the window stayed behind the others. No screenshot proves the Alert of the panel.
- Not proven in the real app: a drag in WKWebView, and `save_store`. They are the two manual checks of the pull request.

### What changed against the text above

- `loadLayout({ load, setAside })` is `openStore(file, io, parse)`, which also answers the write that the page can use.
- The root lists `@dnd-kit/collision` too. `src/layout/edit/` has one more file, `edit-context.ts`, and `model.ts` has `newNode`.
- The tests table gained six tests: the four of the review, `a child of a Flex with grow takes the free space` (step 4), and `a knob that mounts again keeps the range of its first guess` (step 6).
- The lookup of a spec runs once for each name in the page, not once for each widget. A guessed spec gives no units.
- A write of an infinite value fails: JSON has no infinity, and the quark does not change. `docs/plugins.md` holds the limit.
- The flows "Plugin in the browser" and "The built page" of the skill did not run: their ports were in use by other sessions.
