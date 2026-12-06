import type { ComponentType } from "react";
import type { Settings } from "./settings.ts";

/** The version of the contract between the app and a plugin, which `metaData.sclangRpc` of the manifest carries. */
export const SDK_VERSION = 3;

/** The places of the app where a plugin shows a contribution: `panel` is the right half of the window. */
export const SLOTS = ["panel"] as const;

export type SlotId = (typeof SLOTS)[number];

/** The modules that the library of a plugin takes from the page of the app, from the registry `SHARED_GLOBAL`. */
export const SHARED_MODULES = ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "sclang-rpc", "sclang-rpc/react"] as const;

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
}

/** Something a plugin shows in a slot: a React component, which the app renders in its own tree. */
export interface Contribution {
  id: string;
  slot: SlotId;
  title: string;
  /** Downloads the module of the component, when a slot first shows the contribution. */
  load(): Promise<{ default: ComponentType }>;
}

/** The module `./plugin` of a plugin, which pluginSclangRpc generates from its plugin.config.ts. */
export interface PluginDefinition {
  id: string;
  contributions: Contribution[];
  /** The text of the sclang code of the plugin, which the app evaluates when it starts. */
  main?: string;
}

/** A plugin in the catalog of the app: its name in the messages of the app, and the URL of its mf-manifest.json. */
export interface CatalogEntry {
  id: string;
  manifest: string;
}

/** What `metaData.sclangRpc` of the manifest of a plugin holds. */
export interface ManifestData {
  sdkVersion: number;
}

/** A contribution in plugin.config.ts. */
export interface ContributionConfig {
  id: string;
  slot: SlotId;
  title: string;
  /** The path of a module whose default export is a React component, relative to the root of the plugin. */
  component: string;
}

/** The plugin.config.ts at the root of a plugin, which the build and the CLI read in Node. */
export interface PluginConfig {
  id: string;
  /** The Module Federation name of the plugin. */
  name: string;
  /** The path of the sclang code of the plugin, relative to its root. */
  main?: string;
  contributions: ContributionConfig[];
  /** The bridge in development: the UDP address of sclang, and the port of the WebSocket. */
  dev?: Partial<Settings>;
}

/** The configuration of a plugin, with its types, like `defineConfig` of Rsbuild. */
export function definePlugin(config: PluginConfig): PluginConfig {
  return config;
}
