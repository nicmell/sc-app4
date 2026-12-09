import { isRecord } from "sclang-rpc";
import { isPluginDefinition } from "sclang-rpc-bridge/plugin";

import { checkCatalog, checkManifest } from "./manifest.ts";
import { shareModules } from "./shared.ts";

import type { CatalogEntry, PluginDefinition } from "sclang-rpc-bridge/plugin";

/** A plugin of the catalog, with its definition. */
export interface LoadedPlugin {
  entry: CatalogEntry;
  definition: PluginDefinition;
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
 * Reads the manifest of each plugin of `catalog`, and imports its library, which takes the shared modules of the page.
 * A plugin built for another version of the contract stops before its code runs. A plugin that does not load goes to
 * `onError`, and the others load anyway.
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

/** Reads the manifest of the plugin of `entry`, and imports its library. */
async function loadPlugin(entry: CatalogEntry): Promise<LoadedPlugin> {
  const url = new URL("manifest.json", entry.url).href;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answers ${response.status}`);
  }
  const manifest: unknown = await response.json();
  const library = checkManifest(entry, manifest);
  const module: unknown = await import(/* webpackIgnore: true */ library.href);
  const definition = isRecord(module) ? module["default"] : undefined;
  if (!isPluginDefinition(definition)) {
    throw new Error(`${library.href} exports no definition of a plugin`);
  }
  return { entry, definition };
}
