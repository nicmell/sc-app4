import { isRecord } from "sclang-rpc";
import { SDK_VERSION } from "sclang-rpc-bridge/plugin";

import type { CatalogEntry } from "sclang-rpc-bridge/plugin";

function isEntry(entry: unknown): entry is CatalogEntry {
  return (
    isRecord(entry) &&
    typeof entry["id"] === "string" &&
    typeof entry["url"] === "string"
  );
}

function isCatalog(list: unknown): list is CatalogEntry[] {
  return Array.isArray(list) && list.every((entry) => isEntry(entry));
}

/**
 * The plugins of `list`, the answer of the server of the app at `url`, with the URL of each folder made absolute.
 * Throws when `list` is not a list of `{ id, url }`.
 */
export function checkCatalog(list: unknown, url: string): CatalogEntry[] {
  if (!isCatalog(list)) {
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
export function checkManifest(entry: CatalogEntry, manifest: unknown): URL {
  const fields = isRecord(manifest) ? manifest : {};
  const sdkVersion = fields["sdkVersion"];
  if (sdkVersion !== SDK_VERSION) {
    const built =
      sdkVersion === undefined
        ? "no version"
        : `version ${JSON.stringify(sdkVersion)}`;
    throw new Error(
      `${entry.id} is built for ${built} of the contract, and the app has version ${SDK_VERSION}`,
    );
  }
  const id = fields["id"];
  if (id !== entry.id) {
    throw new Error(`the folder ${entry.id} holds the plugin ${String(id)}`);
  }
  const library = fields["entry"];
  if (typeof library !== "string" || library === "") {
    throw new Error(`the manifest of ${entry.id} names no entry`);
  }
  return new URL(library, entry.url);
}
