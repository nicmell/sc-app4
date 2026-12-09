import { SDK_VERSION } from "sclang-rpc-bridge/plugin";

import type { CatalogEntry, PluginManifest } from "sclang-rpc-bridge/plugin";

function isEntry(entry: unknown): entry is CatalogEntry {
  return (
    typeof entry === "object" &&
    entry !== null &&
    typeof (entry as CatalogEntry).id === "string" &&
    typeof (entry as CatalogEntry).url === "string"
  );
}

/**
 * The plugins of `list`, the answer of the server of the app at `url`, with the URL of each folder made absolute.
 * Throws when `list` is not a list of `{ id, url }`.
 */
export function checkCatalog(list: unknown, url: string): CatalogEntry[] {
  if (!Array.isArray(list) || !list.every(isEntry)) {
    throw new Error(
      `the list of the plugins at ${url} is not a list of { id, url }`,
    );
  }
  return list.map((entry) => ({
    id: entry.id,
    url: new URL(entry.url, url).href,
  }));
}

/**
 * The URL of the library of `entry`, from its `manifest`. Throws when the manifest names another version of the
 * contract, another plugin, or no entry.
 */
export function checkManifest(
  entry: CatalogEntry,
  manifest: Partial<PluginManifest>,
): URL {
  if (manifest.sdkVersion !== SDK_VERSION) {
    const built =
      manifest.sdkVersion === undefined
        ? "no version"
        : `version ${manifest.sdkVersion}`;
    throw new Error(
      `${entry.id} is built for ${built} of the contract, and the app has version ${SDK_VERSION}`,
    );
  }
  if (manifest.id !== entry.id) {
    throw new Error(`the folder ${entry.id} holds the plugin ${manifest.id}`);
  }
  if (typeof manifest.entry !== "string" || manifest.entry === "") {
    throw new Error(`the manifest of ${entry.id} names no entry`);
  }
  return new URL(manifest.entry, entry.url);
}
