import { loadRemote, registerRemotes } from "@module-federation/enhanced/runtime";
import { createSclangService, type Connection, type ScopedSclangService } from "sclang-rpc";
import { SDK_VERSION, type CatalogEntry, type HostApi, type PluginDefinition } from "sclang-rpc-plugin";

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
 * Registers the plugins of `catalog` as remotes, and loads their module `./plugin`. A plugin that does not
 * load goes to `onError`, and the others load anyway.
 */
export async function loadPlugins(
  catalog: CatalogEntry[],
  onError: (entry: CatalogEntry, error: unknown) => void,
): Promise<LoadedPlugin[]> {
  registerRemotes(catalog.map((entry) => ({ name: entry.remote, entry: new URL(entry.manifest, location.href).href })));
  const results = await Promise.allSettled(
    catalog.map(async (entry) => {
      const module = await loadRemote<{ default: PluginDefinition }>(`${entry.remote}/plugin`);
      if (!module) throw new Error(`${entry.id} has no module ./plugin`);
      const definition = module.default;
      if (definition.sdkVersion !== SDK_VERSION) {
        throw new Error(`${entry.id} needs version ${definition.sdkVersion} of the contract, and the app has ${SDK_VERSION}`);
      }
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
