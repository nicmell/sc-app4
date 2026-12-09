import type {
  CatalogEntry,
  PluginDefinition,
  PluginManifest,
} from "sclang-rpc-bridge/plugin";
import { checkCatalog, checkManifest } from "./manifest";
import { shareModules } from "./shared";

/** A plugin of the catalog, with its definition. */
export interface LoadedPlugin {
  entry: CatalogEntry;
  definition: PluginDefinition;
}

/** The plugins of the list at `url`, which the server of the app made at its start. */
export async function fetchCatalog(url: string): Promise<CatalogEntry[]> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answers ${response.status}`);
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
  const results = await Promise.allSettled(
    catalog.map(async (entry) => {
      const url = new URL("manifest.json", entry.url).href;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url} answers ${response.status}`);
      const library = checkManifest(
        entry,
        (await response.json()) as Partial<PluginManifest>,
      );
      const module = (await import(/* webpackIgnore: true */ library.href)) as {
        default?: PluginDefinition;
      };
      const definition = module.default;
      if (!definition || !Array.isArray(definition.widgets))
        throw new Error(`${library.href} exports no definition of a plugin`);
      return { entry, definition };
    }),
  );
  const loaded: LoadedPlugin[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") loaded.push(result.value);
    else onError(catalog[index], result.reason);
  });
  return loaded;
}
