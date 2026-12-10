import { isRecord } from "sclang-rpc";

import { checkCatalog, checkManifest } from "./manifest.ts";
import { shareModules } from "./shared.ts";

import type { ComponentType } from "react";
import type { CatalogEntry, Widget } from "sclang-rpc-cli/plugin";

/** A plugin of the catalog, with the widgets of its manifest. */
export interface LoadedPlugin {
  entry: CatalogEntry;
  /** The widgets, by their ids. Each imports its entry when a slot first shows it. */
  widgets: Record<string, Widget>;
}

/** The plugins of the list at `url`, which the server of the app made at its start. */
export async function fetchCatalog(url: string): Promise<CatalogEntry[]> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answers ${response.status}`);
  }
  return checkCatalog(await response.json(), url);
}

/**
 * Reads the manifest of each plugin of `catalog`, after it puts the shared modules of the page in their registry, for
 * the entries of the widgets. A plugin built for another version of the contract stops before its code runs. A plugin
 * that does not load goes to `onError`, and the others load anyway.
 */
export async function loadPlugins(
  catalog: CatalogEntry[],
  onError: (entry: CatalogEntry, error: unknown) => void,
): Promise<LoadedPlugin[]> {
  shareModules();
  const outcomes = await Promise.all(
    catalog.map(async (entry) => {
      try {
        return { entry, plugin: await loadPlugin(entry), error: undefined };
      } catch (error) {
        return { entry, plugin: undefined, error };
      }
    }),
  );
  const loaded: LoadedPlugin[] = [];
  for (const { entry, plugin, error } of outcomes) {
    if (plugin) {
      loaded.push(plugin);
    } else {
      onError(entry, error);
    }
  }
  return loaded;
}

/** Whether the default export of `module` can be a component: a function, or an object such as the one of `memo`. */
function isComponentModule(
  module: unknown,
): module is { default: ComponentType } {
  if (!isRecord(module)) {
    return false;
  }
  const component = module["default"];
  return typeof component === "function" || isRecord(component);
}

/** The module of the entry at `url`. Throws when its default export is no component. */
async function importWidget(url: string): Promise<{ default: ComponentType }> {
  const module: unknown = await import(/* webpackIgnore: true */ url);
  if (!isComponentModule(module)) {
    throw new Error(`${url} exports no component`);
  }
  return module;
}

/** Reads the manifest of the plugin of `entry`, and gives its widgets. */
async function loadPlugin(entry: CatalogEntry): Promise<LoadedPlugin> {
  const url = new URL("manifest.json", entry.url).href;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answers ${response.status}`);
  }
  const manifest: unknown = await response.json();
  const widgets = Object.entries(checkManifest(entry, manifest)).map(
    ([id, { slot, title, url: module }]): [string, Widget] => [
      id,
      { slot, title, component: async () => await importWidget(module) },
    ],
  );
  return { entry, widgets: Object.fromEntries(widgets) };
}
