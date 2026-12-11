# ui-components

The shared UI of sc-app and its plugins, on [audio/ui](https://www.audio-ui.dev) and [shadcn/ui](https://ui.shadcn.com), with Tailwind CSS v4. It holds three kinds of parts: the controls of audio/ui with a label, parts of its own, and parts of shadcn/ui and audio/ui that it exports as they are. It takes the look of audio/ui, and has a light and a dark variant.

## The layout

```text
packages/ui-components/
├── components.json   the configuration of the shadcn CLI
├── installed.json    the items of the registries in src/components, with their files
├── src/
│   ├── components/   the copies of the shadcn CLI: ui/ from shadcn/ui, audio-ui/ from audio/ui
│   ├── design/       the components of our own, a folder each
│   ├── lib/          cn, the alias utils of components.json
│   ├── styles.css    the theme, which the build compiles into the sheet of the library
│   ├── fonts.css     the fonts of the theme, for the pages alone
│   └── index.ts      the exports of the library
├── example/          the demo, with a module for each component in demos/
└── test/             the unit tests
```

- Only the CLI writes into `src/components/`. A folder of `src/design/` holds a component of our own, and a README where its contract needs more than its doc comments.
- `src/index.ts` exports the components of `src/design/`, and the copies that a page uses as they are.

## The components

| Component      | From audio/ui             | What it adds                                      |
| -------------- | ------------------------- | ------------------------------------------------- |
| `Knob`         | `@audio-ui/knob`          | A label under the knob, and a vertical drag       |
| `Fader`        | `@audio-ui/fader`         | A label under the fader, and room for its readout |
| `RockerSwitch` | `@audio-ui/rocker-switch` | A label under the switch                          |

- Each component takes the props of its audio/ui component, and a `label`. The label prints under the control, in small tracked capitals, and names the control for screen readers through `aria-label`. The audio/ui adapters of the knob and the fader give their input `aria-label`, and not `aria-labelledby`.
- `className` goes to the field, the element that holds the control and its label.
- A horizontal fader takes the width of its field. Its readout shows above the thumb, centered on it, so the field leaves room above and at both ends.
- The knob and the fader follow the rules of audio/ui for values: `value` with `onValueChange`, or `defaultValue`, and `onValueCommit` at the end of a gesture. Its kernel, UI SDK, warns about `value` and `defaultValue` together. A knob without `defaultValue` resets to the middle of its travel.
- The audio/ui fader has no log scale, unlike the knob. A frequency fader maps a position from 0 to 1 itself, as the fader of the plugin `controls` does with its spec.

The parts of our own:

| Component                                      | What it is                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [`ZoomFrame`](src/design/zoom-frame/README.md) | A view with a bar for time along its bottom edge and a bar for the levels along its right edge             |
| `StatusBar`                                    | An LED of audio/ui and the text of a status, which screen readers read at each change                      |
| [`LogView`](src/design/log-view/README.md)     | Text in the mono font, in a scroll area that follows new text, with a Clear button for `onClear`           |
| `PaletteItem`                                  | An item of a palette: a card with the name of what a drag of it adds                                       |
| `DropZone`                                     | A place that takes drops, with a dashed border, an `active` state and an `empty` state that shows a `hint` |
| `InsertionLine`                                | The line that shows where a drop lands, inside a `DropZone`                                                |
| `SelectionFrame`                               | A frame around an element of an editor, with an outline and a tag while it is `selected`                   |
| `Autocomplete`                                 | A text input with a list of the suggestions that match its text, each with a value and a detail            |

- `StatusBar` takes a `light`: `on`, `waiting`, which blinks, or `error`, in the destructive tone. The page gives the light and the text of its status, as `Shell.tsx` of the app does. The text says the state, so the LED stays out of the accessibility tree.
- The parts of the layout editor of the app are `PaletteItem`, `DropZone`, `InsertionLine` and `SelectionFrame`. They hold no logic of a drag. Each one takes `ref` as a plain prop, and passes its other props to its element, such as `style` and the handlers of events. So the page gives each one the `ref` of a hook of dnd-kit.
- `DropZone` is `position: relative`. Its hint and the `InsertionLine` are `position: absolute`, so neither takes a cell of a zone that is a grid. The page computes where the line goes, and gives it as `style`.
- The tag of a `SelectionFrame` shows its `label` and its `action`, such as a Delete button, next to its `children`. The page makes only the children `inert`: an `inert` frame disables its own action too.
- `Autocomplete` builds on the autocomplete of Base UI, as `LogView` builds on its scroll area. Its `value` is the text of its input, so any text is a value, in the list or not. The combobox of Base UI takes no value outside its list. A suggestion shows its `value`, and its `detail` beside it. If no suggestion matches the text, the list shows `empty`. `onOpenChange` takes each opening of the list, so the page can load the suggestions again.

The library also exports some parts of shadcn/ui and audio/ui as they are, with their own names and props. They are `ToggleGroup` and `ToggleGroupItem`, `Button`, `Spinner`, `ScrollArea`, `Input`, and `ParameterField` of audio/ui. `Alert`, `Tooltip`, `Empty`, `Tabs`, `Field`, `Select` and `ResizablePanelGroup` go out with their parts.

- A `ResizablePanelGroup` fills its parent: react-resizable-panels 4 sets its height and its width to 100%. A panel holds its children in a block of its own size, so a child takes `height: 100%` to fill it.
- When the user presses the pressed item, a `ToggleGroup` with one choice gives an empty array. A page that keeps one choice ignores that array.

## The copies of the registries

The shadcn CLI copies the items of shadcn/ui into `src/components/ui/`, and those of audio/ui into `src/components/audio-ui/`, whatever the aliases of `components.json`. `installed.json` maps the name of each item to the files that the CLI wrote for it. `test/installed.test.ts` compares it with the files of those folders. If a file has no item, an item names a missing file, or two items name one file, the test fails.

- An item brings the items that it depends on, and each of them has an entry of its own. `knob` brings `knob-react`, and `fader` brings `fader-react`. `parameter-field` brings `typed-value` and `input-group`, which brings `button`, `input` and `textarea`. `toggle-group` brings `toggle`. `field` brings `label` and `separator`.
- `resizable` brings `react-resizable-panels`. The other items take `@base-ui/react`, `@ui-sdk/core` and `@ui-sdk/react`, `class-variance-authority`, `cn` and `@phosphor-icons/react`. `tabs` and `select` bring no other item. `tabs`, `field` and `select` bring no package that the package does not have.
- The copies differ from the registry where the strict options of `tsconfig.base.json` need it. Under `exactOptionalPropertyTypes`, an optional prop or option goes in only with a value. `fader/core.ts` exports `PartProps`, which the types of `dist` need. `spinner.tsx` takes the props of its icon, and `scroll-area.tsx` does not import React, which it does not use.
- Prettier and rslint leave `src/components/audio-ui/` and `src/components/ui/` out, and tsc checks them.

## Use

```tsx
import "ui-components/styles.css";
import "ui-components/fonts.css";
import { Knob } from "ui-components";

<Knob
  label="Pan"
  min={-1}
  max={1}
  step={0.01}
  anchor={0}
  value={pan}
  onValueChange={setPan}
/>;
```

- The entry of a page imports the sheet once. In the app, `src/main.tsx` imports it, and the page alone of a plugin imports it in its `src/index.tsx`. A component never imports it.
- `ui-components/fonts.css` loads Geist and Geist Mono, the fonts of the theme. The pages alone import it. The app keeps its own font.
- The library of a plugin takes `ui-components` from the page of the app, as a shared module. [Plugins](../../docs/plugins.md) describes the registry.

## The theme

`src/styles.css` holds the theme of the preset. Its base library is `base`, which is `@base-ui/react`, its style is `nova`, and its accent is `sky`. Its icons come from Phosphor. The rest keeps the defaults: the base color `neutral`, Geist and Geist Mono, and the default radius. The skin of audio/ui is Digital, its default, which adds no skin class.

- `:root` holds the tokens of the light variant, such as `--background`, `--foreground`, `--primary` and `--border`. Its `@variant dark` holds those of the dark variant.
- The variant `dark` applies under an element with the class `dark`, or under a root without the class `light` while the system is dark. So a page follows `prefers-color-scheme`, and forces a scheme with `class="dark"` or `class="light"` on `<html>`. The app and the pages alone set no class, and follow the system.
- The sheet holds the preflight of Tailwind CSS, its reset of the native elements. It paints no `body`: each page paints its own, with the tokens.
- The CSS Modules of a plugin take the colors of the theme from the tokens, such as `var(--muted-foreground)`.
- `@import "tailwindcss" source(none)` and `@source` make every build scan the files of `src`, and only those.

## The demo

`yarn workspace ui-components dev` serves `example/` on port 3002, with a switch of the color scheme. It builds the components and their sheet from the sources.

- Each module of `example/demos/` gives a section of the page, in the order of the file names. It exports `title`, the title of the section, and the content of the section as its default export. `App.tsx` throws on a module without them.

## Build

`yarn workspace ui-components build` builds `dist` with Rslib: a module and its types for each TypeScript file of `src`, and `dist/styles.css`, the compiled sheet. The page of the app and the plugins take the sheet from `dist`. Rslib rewrites the imports of `ui-components/...` into relative paths.

- The page of the app takes the components from `src`, through the condition `source`, and the sheet from `dist`. A class that a change of `src` adds has no rule in the page until `yarn build:packages` builds the sheet again.

## Add or update an item

The shadcn CLI of the package reads `components.json`. Its aliases name the package itself, such as `ui-components/lib/utilities`. So a copied file resolves in the same way from the app, the plugins and the package. Each alias needs an export in `package.json`, which `test/aliases.test.ts` checks.

```sh
yarn workspace ui-components shadcn add <name>
yarn workspace ui-components shadcn add @audio-ui/<name>
```

- The first form takes an item of shadcn/ui, and the second an item of audio/ui. `--dry-run` lists the files that an item writes, and whether each one differs from the copy in the package. `--diff` shows the lines that differ.
- If an item has hooks, the CLI writes them into `src/hooks/`. It installs the packages of an item with Yarn, so the 7-day rule of the repository applies.
- A new item goes into `installed.json` with its files, and so does each item that it brings.
- `--overwrite` replaces the copies of an item with the version of the registry. The changes of the copies, in the section above, then go in again by hand.
- The export `./components/*` gives `.tsx` files. If a copied file imports a `.ts` file of `src/components/` by the name of the package, that import needs an export of its own.
- An audio control of audio/ui gets a component in a folder of `src/design/`, with `ControlField` for its label, as `Knob` does. A part with a label of its own, such as `ParameterField`, or with no label, goes out of `src/index.ts` as it is. The demo shows each one, with a module in `example/demos/`.
- `shadcn init` and `shadcn apply` refuse the package, because no framework of theirs builds it. A new preset goes through a scratch Vite project: `init` with the preset there, then a copy of its tokens into `src/styles.css`.
