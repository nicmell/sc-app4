# ui-components

The shared UI of sc-app and its plugins. Its components wrap those of [audio/ui](https://www.audio-ui.dev), which builds on [shadcn/ui](https://ui.shadcn.com) and Tailwind CSS v4. The library takes the look of audio/ui, and has a light and a dark variant.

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
- The variant `dark` applies under an element with the class `dark`, or under a root without the class `light` while the system is dark. So a page follows `prefers-color-scheme`, and forces a scheme with `class="dark"` or `class="light"` on `<html>`. The app sets `class="dark"`.
- The sheet holds the preflight of Tailwind CSS, its reset of the native elements. It paints no `body`: each page paints its own, with the tokens.
- The CSS Modules of a plugin take the colors of the theme from the tokens, such as `var(--muted-foreground)`.
- `@import "tailwindcss" source(none)` and `@source` make every build scan the files of `src`, and only those.

## The demo

`yarn workspace ui-components dev` serves `example/` on port 3002: each component in its sizes and states, and a switch of the color scheme. It builds the components and their sheet from the sources.

## Build

`yarn workspace ui-components build` builds `dist` with Rslib: a module and its types for each file of `src`, and `dist/styles.css`, the compiled sheet. The page of the app and the example take the sheet from `dist`. Rslib rewrites the imports of `ui-components/...` into relative paths.

## Add a component

The shadcn CLI of the package reads `components.json`. Its aliases name the package itself, such as `ui-components/lib/utilities`. So a copied file resolves in the same way from the app, the example and the package. Each alias needs an export in `package.json`, which `test/aliases.test.ts` checks.

```sh
yarn workspace ui-components shadcn add @audio-ui/<name>
```

- The CLI writes the files of audio/ui into `src/components/audio-ui/`, those of shadcn/ui into `src/components/ui/`, and hooks into `src/hooks/`. It installs their packages with Yarn, so the 7-day rule of the repository applies.
- The export `./components/*` gives `.tsx` files. If a copied file imports a `.ts` file of `src/components/` by the name of the package, that import needs an export of its own.
- Prettier and rslint leave `src/components/audio-ui/` out, and tsc checks it. The copies differ from the registry in two ways, for the strict options of `tsconfig.base.json`. Under `exactOptionalPropertyTypes`, an optional prop or option goes in only with a value. And `fader/core.ts` exports `PartProps`, which the types of `dist` need. `shadcn add --diff` shows those changes against a newer version.
- A new component of the library wraps the copied one in `src/`, with `ControlField` for its label, and `src/index.ts` exports it. The demo shows it.
- `shadcn init` and `shadcn apply` refuse the package, because no framework of theirs builds it. A new preset goes through a scratch Vite project: `init` with the preset there, then a copy of its tokens into `src/styles.css`.
