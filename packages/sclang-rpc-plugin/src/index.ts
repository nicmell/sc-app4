import type { SclangService } from "sclang-rpc";

/** The version of the contract: a plugin declares the one it was built for. */
export const SDK_VERSION = 1;

/** A place of the app where a plugin shows a contribution: `panel` is the right half of the window. */
export type SlotId = "panel";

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

/** The module `./plugin` of a plugin, which Module Federation exposes from `src/plugin.config.ts`. */
export interface PluginDefinition {
  id: string;
  sdkVersion: typeof SDK_VERSION;
  contributions: Contribution[];
  /** Runs once per page, before the first mount. */
  activate?(host: HostApi): void | Promise<void>;
}

/** A plugin in the catalog of the app: its Module Federation name and the URL of its manifest. */
export interface CatalogEntry {
  id: string;
  remote: string;
  manifest: string;
}

/** The PluginDefinition of `src/plugin.config.ts`, with the version of the contract that the plugin is built for. */
export function definePlugin(definition: Omit<PluginDefinition, "sdkVersion">): PluginDefinition {
  return { ...definition, sdkVersion: SDK_VERSION };
}
