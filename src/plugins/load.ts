import { createInstance } from "@module-federation/runtime";
import { isRecord } from "sclang-rpc";

import { checkCatalog, checkManifest } from "./manifest.ts";
import { sharedModules } from "./shared.ts";

import type { ModuleFederation } from "@module-federation/runtime";
import type { ComponentType } from "react";
import type { Json } from "sclang-rpc";
import type { CatalogEntry, ManifestWidget } from "sclang-rpc-cli/plugin";

/** The component of a widget, which takes its props as JSON. */
export type WidgetComponent = ComponentType<Record<string, Json>>;

/** A widget of the manifest of a plugin, with the module of its expose. */
export interface LoadedWidget extends ManifestWidget {
  component: () => Promise<{ default: WidgetComponent }>;
}

/** A plugin of the catalog, with the widgets of its manifest. */
export interface LoadedPlugin {
  entry: CatalogEntry;
  /** The widgets, by their ids. Each loads its expose when the panel first shows it. */
  widgets: Record<string, LoadedWidget>;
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
 * Reads the manifest of each plugin of `catalog`, and registers its library as a remote of the runtime of Module
 * Federation of the page, which gives the libraries the shared modules. A plugin built for another version of the
 * contract stops before its code runs. A plugin that does not load goes to `onError`, and the others load anyway.
 */
export async function loadPlugins(
  catalog: CatalogEntry[],
  onError: (entry: CatalogEntry, error: unknown) => void,
): Promise<LoadedPlugin[]> {
  // No plugin id has an `_`: no remote takes the name of the host.
  const federation = createInstance({
    name: "sc_app",
    remotes: [],
    shared: sharedModules(),
  });
  const outcomes = await Promise.all(
    catalog.map(async (entry) => {
      try {
        return {
          entry,
          plugin: await loadPlugin(federation, entry),
          error: undefined,
        };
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
): module is { default: WidgetComponent } {
  if (!isRecord(module)) {
    return false;
  }
  const component = module["default"];
  return typeof component === "function" || isRecord(component);
}

/**
 * The module of the expose `name` of `federation`, such as `controls/controls.freq`. Throws when its default export is
 * no component.
 */
async function loadWidget(
  federation: ModuleFederation,
  name: string,
): Promise<{ default: WidgetComponent }> {
  const module: unknown = await federation.loadRemote(name);
  if (!isComponentModule(module)) {
    throw new Error(`${name} exports no component`);
  }
  return module;
}

/** Reads the manifest of the plugin of `entry`, registers its library with `federation`, and gives its widgets. */
async function loadPlugin(
  federation: ModuleFederation,
  entry: CatalogEntry,
): Promise<LoadedPlugin> {
  const url = new URL("mf-manifest.json", entry.url).href;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answers ${response.status}`);
  }
  const manifest: unknown = await response.json();
  const widgets = Object.entries(checkManifest(entry, manifest)).map(
    ([id, widget]): [string, LoadedWidget] => [
      id,
      {
        ...widget,
        component: async () =>
          await loadWidget(federation, `${entry.id}/${id}`),
      },
    ],
  );
  federation.registerRemotes([{ name: entry.id, entry: url }]);
  return { entry, widgets: Object.fromEntries(widgets) };
}
