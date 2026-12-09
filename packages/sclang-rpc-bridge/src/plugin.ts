import { isRecord } from "sclang-rpc";

import type { ComponentType } from "react";

/** The version of the contract between the app and a plugin, which the manifest.json of a library carries. */
export const SDK_VERSION = 8;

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

/** The manifest.json of the library of a plugin, next to its entry. */
export interface PluginManifest {
  id: string;
  /** The version of the contract that the library follows. */
  sdkVersion: number;
  /** The path of the module of the library, relative to the manifest. */
  entry: string;
  /** The folders of the library that the app gives to sclang with --include-path, relative to the manifest. */
  includePaths: string[];
}

/** Something a plugin shows in a slot: a React component, which the app renders in its own tree. */
export interface Widget {
  id: string;
  slot: SlotId;
  title: string;
  /** The module of the component. */
  load: () => Promise<{ default: ComponentType }>;
}

/** The module `./plugin` of a plugin, which pluginLibrary generates from its plugin.config.ts: the default export of its library. */
export interface PluginDefinition {
  id: string;
  widgets: Widget[];
}

/** Whether `value` is the id of a slot. */
export function isSlot(value: unknown): value is SlotId {
  return SLOTS.some((slot) => slot === value);
}

function isWidget(value: unknown): value is Widget {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    isSlot(value["slot"]) &&
    typeof value["title"] === "string" &&
    typeof value["load"] === "function"
  );
}

/** Whether `value` is a PluginDefinition, as far as JavaScript can tell: `load` is a function. */
export function isPluginDefinition(value: unknown): value is PluginDefinition {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    Array.isArray(value["widgets"]) &&
    value["widgets"].every((widget) => isWidget(widget))
  );
}

/** A plugin of the plugins folder of the app: its id, and the URL of its folder on the server of the app. */
export interface CatalogEntry {
  id: string;
  url: string;
}

/** A widget in plugin.config.ts. */
export interface WidgetConfig {
  id: string;
  slot: SlotId;
  title: string;
  /** The path of a module whose default export is a React component, relative to the root of the plugin. */
  component: string;
}

/** The plugin.config.ts at the root of a plugin, which pluginLibrary reads in Node. */
export interface PluginConfig {
  id: string;
  /**
   * The folders of the sclang code of the plugin, relative to its root. The library holds a copy of each, and the app
   * gives them to sclang with --include-path.
   */
  includePaths?: string[];
  widgets: WidgetConfig[];
}

/** The configuration of a plugin, with its types, like `defineConfig` of Rsbuild. */
export function definePlugin(config: PluginConfig): PluginConfig {
  return config;
}
