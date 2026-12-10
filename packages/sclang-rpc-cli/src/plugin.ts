import type { ComponentType } from "react";

/** The version of the contract between the app and a plugin, which the manifest.json of a library carries. */
export const SDK_VERSION = 10;

/** The places of the app where a plugin shows a widget: `panel` is the right half of the window. */
export const SLOTS = ["panel"] as const;

export type SlotId = (typeof SLOTS)[number];

/** The modules that the library of a plugin takes from the page of the app, from the registry `SHARED_GLOBAL`. */
export const SHARED_MODULES = [
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "sclang-rpc",
  "sclang-rpc/react",
  "ui-components",
] as const;

export type SharedModule = (typeof SHARED_MODULES)[number];

/** The global of the page of the app that holds the shared modules, by name. */
export const SHARED_GLOBAL = "__SC_APP_SHARED__";

/** A widget in the manifest.json of a library. */
export interface ManifestWidget {
  slot: SlotId;
  title: string;
  /** The path of the ES module of the widget, relative to the manifest. Its default export is the component. */
  entry: string;
}

/** The manifest.json of the library of a plugin, next to the entries of its widgets. */
export interface PluginManifest {
  id: string;
  /** The version of the contract that the library follows. */
  sdkVersion: number;
  /** The folders of the library that the app gives to sclang with --include-path, relative to the manifest. */
  includePaths: string[];
  /** The widgets, by their ids, in the order of plugin.config.ts. */
  widgets: Record<string, ManifestWidget>;
}

type Letter =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z";

/** The id of a widget, a key of `widgets`, which starts with a letter. Why: docs/plugins.md, plugin.config.ts. */
export type WidgetId = `${Letter | Uppercase<Letter>}${string}`;

/** Something a plugin shows in a slot: a React component, which the app renders in its own tree. */
export interface Widget {
  slot: SlotId;
  title: string;
  /** The module of the component, such as `async () => await import("./src/Freq.tsx")`. The app renders its default export. */
  component: () => Promise<{ default: ComponentType }>;
}

/** The plugin.config.ts at the root of a plugin, which the CLI reads in Node to build its library and its manifest. */
export interface PluginConfig {
  id: string;
  /**
   * The folders of the sclang code of the plugin, relative to its root. The library holds a copy of each, and the app
   * gives them to sclang with --include-path.
   */
  includePaths?: string[];
  /** The widgets, by their ids, in the order of their slot. */
  widgets: Record<WidgetId, Widget>;
}

/** Whether `value` is the id of a slot. */
export function isSlot(value: unknown): value is SlotId {
  return SLOTS.some((slot) => slot === value);
}

/** A plugin of the plugins folder of the app: its id, and the URL of its folder on the server of the app. */
export interface CatalogEntry {
  id: string;
  url: string;
}

/** The configuration of a plugin, with its types, like `defineConfig` of Rsbuild. */
export function definePlugin(config: PluginConfig): PluginConfig {
  return config;
}
