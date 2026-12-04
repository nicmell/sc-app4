import { loadRemote, registerRemotes } from "@module-federation/enhanced/runtime";
import { useEffect, useRef, useState } from "react";
import type { Connection } from "./connection.ts";
import {
  SDK_VERSION,
  type CatalogEntry,
  type Contribution,
  type HostApi,
  type Parcel,
  type PluginDefinition,
  type SlotId,
} from "./index.ts";
import { createSclangService, type PluginService } from "./service.ts";

/** A plugin of the catalog, with its definition. */
export interface LoadedPlugin {
  entry: CatalogEntry;
  definition: PluginDefinition;
}

/** A plugin with the HostApi that its parcels get. */
export interface ActivePlugin extends LoadedPlugin {
  host: HostApi;
  service: PluginService;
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

const NO_PROPS: Record<string, unknown> = {};

/** Mounts the parcel of `contribution` in an element of its own while the component is mounted. */
export function ParcelHost({
  contribution,
  host,
  props = NO_PROPS,
}: {
  contribution: Contribution;
  host: HostApi;
  props?: Record<string, unknown>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const parcel = useRef<Parcel | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    const domElement = ref.current!;
    const args = () => ({ domElement, host, props });
    let cancelled = false;
    (async () => {
      try {
        const loaded = await contribution.load();
        if (cancelled) return;
        await loaded.bootstrap?.();
        await loaded.mount(args());
        if (cancelled) return void loaded.unmount(args());
        parcel.current = loaded;
      } catch (caught) {
        setError(caught instanceof Error ? caught : new Error(String(caught)));
      }
    })();
    return () => {
      cancelled = true;
      parcel.current?.unmount(args()).catch(console.error);
      parcel.current = null;
    };
  }, [contribution, host]);

  useEffect(() => {
    if (ref.current) void parcel.current?.update?.({ domElement: ref.current, host, props });
  }, [props]);

  if (error) {
    return (
      <div role="alert">
        {contribution.title} is not available: {error.message}
      </div>
    );
  }
  return <div ref={ref} data-plugin={contribution.id} />;
}

/** The parcels of every contribution of `plugins` to `slot`. */
export function PluginSlot({ slot, plugins }: { slot: SlotId; plugins: ActivePlugin[] }) {
  return (
    <>
      {plugins.flatMap((plugin) =>
        plugin.definition.contributions
          .filter((contribution) => contribution.slot === slot)
          .map((contribution) => (
            <ParcelHost key={`${plugin.entry.id}/${contribution.id}`} contribution={contribution} host={plugin.host} />
          )),
      )}
    </>
  );
}
