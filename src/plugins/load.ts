import { loadRemote, registerRemotes } from "@module-federation/enhanced/runtime";
import { createSclangService, type Connection, type ScopedSclangService } from "sclang-rpc";
import { SDK_VERSION, type CatalogEntry, type HostApi, type ManifestData, type PluginDefinition } from "sclang-rpc-plugin";

/** A plugin of the catalog, with its definition. */
export interface LoadedPlugin {
  entry: CatalogEntry;
  definition: PluginDefinition;
}

/** A plugin with the HostApi that its parcels get. */
export interface ActivePlugin extends LoadedPlugin {
  host: HostApi;
  service: ScopedSclangService;
}

/**
 * Reads the manifest of each plugin of `catalog`, registers the plugin as a remote under the name in its manifest,
 * and loads its module `./plugin`. A plugin built for another version of the contract stops before its code runs.
 * A plugin that does not load goes to `onError`, and the others load anyway.
 */
export async function loadPlugins(
  catalog: CatalogEntry[],
  onError: (entry: CatalogEntry, error: unknown) => void,
): Promise<LoadedPlugin[]> {
  const results = await Promise.allSettled(
    catalog.map(async (entry) => {
      const url = new URL(entry.manifest, location.href).href;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url} answers ${response.status}`);
      const manifest = (await response.json()) as { name: string; metaData?: { sclangRpc?: ManifestData } };
      const sdkVersion = manifest.metaData?.sclangRpc?.sdkVersion;
      if (sdkVersion !== SDK_VERSION) {
        const built = sdkVersion === undefined ? "no version" : `version ${sdkVersion}`;
        throw new Error(`${entry.id} is built for ${built} of the contract, and the app has version ${SDK_VERSION}`);
      }
      registerRemotes([{ name: manifest.name, entry: url }]);
      const module = await loadRemote<{ default: PluginDefinition }>(`${manifest.name}/plugin`);
      if (!module) throw new Error(`${entry.id} has no module ./plugin`);
      return { entry, definition: module.default };
    }),
  );
  const loaded: LoadedPlugin[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") loaded.push(result.value);
    else onError(catalog[index], result.reason);
  });
  return loaded;
}

/** Gives each plugin a HostApi with a SclangService of its own over `connection`, then runs its `activate`. */
export async function activatePlugins(
  plugins: LoadedPlugin[],
  connection: Connection,
  notify: HostApi["notify"],
): Promise<ActivePlugin[]> {
  return Promise.all(
    plugins.map(async (plugin) => {
      const service = createSclangService(connection);
      const host: HostApi = { apiVersion: 1, sclang: service, notify };
      try {
        await plugin.definition.activate?.(host);
      } catch (error) {
        notify(`${plugin.entry.id}: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
      return { ...plugin, host, service };
    }),
  );
}
