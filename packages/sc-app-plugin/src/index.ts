import type { AllMethods, AnyMethodName, CallArgs, NotificationMethod, NotificationParams } from "sclang-rpc";

export { connectSclang, statusText, type Bridge, type Connection, type Status } from "./connection.ts";
export { createSclangService, type PluginService } from "./service.ts";

/** The version of the contract: a plugin declares the one it was built for. */
export const SDK_VERSION = 1;

/** A place of the app where a plugin shows a contribution: `panel` is the right half of the window. */
export type SlotId = "panel";

/** The methods of sclang that a plugin may call: all but `hello`. */
export type PluginMethod = Exclude<AnyMethodName, "hello">;

/** The connection of the app to sclang, as a plugin sees it. */
export interface SclangService {
  /** Calls `method` like `SclangClient.request`. `hello` and `release` with `all` reject with -32600. */
  request<M extends PluginMethod>(method: M, ...args: CallArgs<M>): Promise<AllMethods[M]["result"]>;
  /** Adds a listener of the notification `method`, and returns the function that removes it. */
  on<N extends NotificationMethod>(method: N, listener: (params: NotificationParams<N>) => void): () => void;
  /** Calls `listener` with true while sclang answers, now and at every change; returns the function that removes it. */
  onReady(listener: (ready: boolean) => void): () => void;
}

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

/** The module `./plugin` of a plugin. */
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
