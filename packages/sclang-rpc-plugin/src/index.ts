import type { SclangService } from "sclang-rpc";
import type { Settings } from "sclang-rpc-bridge/settings";

/** The version of the contract between the app and a plugin, which `metaData.sclangRpc` of the manifest carries. */
export const SDK_VERSION = 2;

/** The places of the app where a plugin shows a contribution: `panel` is the right half of the window. */
export const SLOTS = ["panel"] as const;

export type SlotId = (typeof SLOTS)[number];

/** What the app offers a plugin. */
export interface HostApi {
  apiVersion: 1;
  sclang: SclangService;
  /** Writes `message` in the output panel of the app. */
  notify(message: string, kind?: "info" | "error"): void;
}

export interface ParcelProps<P = Record<string, unknown>> {
  /** The element of the app where the parcel draws. */
  domElement: HTMLElement;
  /** The prefix of the ids of `useId` in the React root of the parcel: the host gives each root its own. */
  identifierPrefix: string;
  host: HostApi;
  /** The data of the slot. */
  props: P;
}

/** A unit that draws inside an element of the app, with the life cycle of a single-spa parcel. */
export interface Parcel<P = Record<string, unknown>> {
  /** Runs once, before the first mount. */
  bootstrap?(): Promise<void>;
  mount(props: ParcelProps<P>): Promise<void>;
  update?(props: ParcelProps<P>): Promise<void>;
  unmount(props: ParcelProps<P>): Promise<void>;
}

/** Something a plugin shows in a slot. `load` downloads its parcel only when the slot shows it. */
export interface Contribution {
  id: string;
  slot: SlotId;
  title: string;
  load(): Promise<Parcel>;
}

/** The module `./plugin` of a plugin, which pluginSclangRpc generates from its plugin.config.ts. */
export interface PluginDefinition {
  id: string;
  contributions: Contribution[];
  /** The sclang code of the plugin. */
  main?: string;
  /** Runs once per page, before the first mount. */
  activate?(host: HostApi): void | Promise<void>;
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
  /** The path of the sclang code of the plugin, relative to its root: main.scd if that file exists, none with false. */
  main?: string | false;
  contributions: ContributionConfig[];
  /** The bridge in development: the UDP address of sclang, and the port of the WebSocket. */
  dev?: Partial<Settings>;
}

/** The configuration of a plugin, with its types, like `defineConfig` of Rsbuild. */
export function definePlugin(config: PluginConfig): PluginConfig {
  return config;
}
