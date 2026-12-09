# ui-components

The shared UI of sc-app and its plugins, on [audio/ui](https://www.audio-ui.dev) and [shadcn/ui](https://ui.shadcn.com), with Tailwind CSS v4. It holds three kinds of parts: the controls of audio/ui with a label, parts of its own, and parts of shadcn/ui and audio/ui that it exports as they are. It takes the look of audio/ui, and has a light and a dark variant.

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
- The audio/ui fader has no log scale, unlike the knob. A frequency fader maps a position from 0 to 1 itself, as `Freq` of the example plugin does.

The parts of our own:

| Component   | What it is                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------ |
| `ZoomFrame` | A view with a bar for time along its bottom edge and a bar for the levels along its right edge   |
| `StatusBar` | An LED of audio/ui and the text of a status, which screen readers read at each change            |
| `LogView`   | Text in the mono font, in a scroll area that follows new text, with a Clear button for `onClear` |

- `ZoomFrame` takes an axis `x` for time and an axis `y` for the levels. Each axis has a `label`, a `zoom` that grows as it zooms in, a `min`, a `max`, a `defaultZoom` and `onZoomChange`, on an exponential scale. The frame is controlled: the page keeps the zoom of each axis, as the scope of the example does.
- Its gestures follow the waveform of the audio editor of audio/ui. `mod` or Ctrl with the wheel zooms the levels over their bar, and time anywhere else. Chromium, and the WebKit of the app, send a trackpad pinch as a wheel with Ctrl. A plain wheel stays with the page, so the panel around the frame still scrolls. A drag along a bar puts the end of its thumb under the pointer.
- Each bar holds a range input that takes the focus, for the keyboard and screen readers. The arrows, `+` and `-` zoom by 1.25, as in the viewport of ui-sdk, and the Page keys by 4 such steps. Home and End go to the ends, and `0` and a double click go back to `defaultZoom`.
- Time zooms from the left edge of the view, and the levels around the middle. The thumbs show no number: the thumb of time starts at the left edge, and that of the levels sits in the middle.
- `StatusBar` takes a `light`: `on`, `waiting`, which blinks, or `error`, in the destructive tone. The page gives the light and the text of its status, as `Shell.tsx` of the app does. The text says the state, so the LED stays out of the accessibility tree.
- `LogView` stays at the end of its text unless the user scrolled up. A text that fits, such as the empty text after a Clear, shows its end, and a resize keeps the end in view. With `onClear`, a Clear button shows at its top right.

The library also exports these parts of shadcn/ui and audio/ui as they are, with their own names and props: `ToggleGroup` and `ToggleGroupItem`, `Button`, `Alert` and its parts, `Tooltip` and its parts, `Spinner`, `Empty` and its parts, `ResizablePanelGroup`, `ResizablePanel` and `ResizableHandle`, and `ParameterField` of audio/ui.

- A `ResizablePanelGroup` fills its parent: react-resizable-panels 4 sets its height and its width to 100%. A panel holds its children in a block of its own size, so a child takes `height: 100%` to fill it.
- A `ToggleGroup` with one choice gives an empty array when the user presses the pressed item. A page that keeps one choice ignores that array.

## The copies of the registries

The shadcn CLI copies these items of the registries into the package. An item also brings the items that it depends on.

| Registry  | Folder                     | Items                                                                                                                                      |
| --------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| shadcn/ui | `src/components/ui/`       | `alert`, `button`, `empty`, `input`, `input-group`, `resizable`, `scroll-area`, `spinner`, `textarea`, `toggle`, `toggle-group`, `tooltip` |
| audio/ui  | `src/components/audio-ui/` | `fader`, `knob`, `led`, `parameter-field`, `rocker-switch`, `typed-value`, and `measured-box.ts` of the fader                              |

- `input-group` brings `button`, `input` and `textarea`, and `toggle-group` brings `toggle`. `parameter-field` brings `typed-value` and `input-group`.
- `resizable` brings `react-resizable-panels`. The other items take `@base-ui/react`, `@ui-sdk/core` and `@ui-sdk/react`, `class-variance-authority`, `cn` and `@phosphor-icons/react`.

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

`yarn workspace ui-components dev` serves `example/` on port 3002: each component in its sizes and states, and a switch of the color scheme. It builds the components and their sheet from the sources.

## Build

`yarn workspace ui-components build` builds `dist` with Rslib: a module and its types for each file of `src`, and `dist/styles.css`, the compiled sheet. The page of the app and the example take the sheet from `dist`. Rslib rewrites the imports of `ui-components/...` into relative paths.

- The page of the app takes the components from `src`, through the condition `source`, and the sheet from `dist`. A class that a change of `src` adds has no rule in the page until `yarn build:packages` builds the sheet again.

## Add a component

The shadcn CLI of the package reads `components.json`. Its aliases name the package itself, such as `ui-components/lib/utilities`. So a copied file resolves in the same way from the app, the example and the package. Each alias needs an export in `package.json`, which `test/aliases.test.ts` checks.

```sh
yarn workspace ui-components shadcn add <name>
yarn workspace ui-components shadcn add @audio-ui/<name>
```

- The first form takes an item of shadcn/ui, and the second an item of audio/ui. `--dry-run` lists the files that an item writes, and whether each one differs from the copy in the package.
- The CLI writes the files of audio/ui into `src/components/audio-ui/`, whatever the aliases of `components.json`, and those of shadcn/ui into `src/components/ui/`. It writes the hooks of an item, if it has any, into `src/hooks/`. It installs their packages with Yarn, so the 7-day rule of the repository applies.
- A new item goes into the table of the copies above.
- The export `./components/*` gives `.tsx` files. If a copied file imports a `.ts` file of `src/components/` by the name of the package, that import needs an export of its own.
- Prettier and rslint leave `src/components/audio-ui/` and `src/components/ui/` out, and tsc checks them. The copies differ from the registry where the strict options of `tsconfig.base.json` need it. Under `exactOptionalPropertyTypes`, an optional prop or option goes in only with a value. `fader/core.ts` exports `PartProps`, which the types of `dist` need. `spinner.tsx` takes the props of its icon, and `scroll-area.tsx` does not import React, which it does not use. `shadcn add --diff` shows those changes against a newer version.
- An audio control of audio/ui gets a component in `src/`, with `ControlField` for its label, as `Knob` does. A part with a label of its own, such as `ParameterField`, or with no label, goes out of `src/index.ts` as it is. The demo shows each one.
- `shadcn init` and `shadcn apply` refuse the package, because no framework of theirs builds it. A new preset goes through a scratch Vite project: `init` with the preset there, then a copy of its tokens into `src/styles.css`.
