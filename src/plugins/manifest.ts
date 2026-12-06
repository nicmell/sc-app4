import { SDK_VERSION, type CatalogEntry, type PluginManifest } from "sclang-rpc-bridge/plugin";

/**
 * The URL of the library of `entry`, from its `manifest`. Throws when the manifest names another version of the
 * contract, another plugin, or no entry.
 */
export function checkManifest(entry: CatalogEntry, manifest: Partial<PluginManifest>): URL {
  if (manifest.sdkVersion !== SDK_VERSION) {
    const built = manifest.sdkVersion === undefined ? "no version" : `version ${manifest.sdkVersion}`;
    throw new Error(`${entry.id} is built for ${built} of the contract, and the app has version ${SDK_VERSION}`);
  }
  if (manifest.id !== entry.id) throw new Error(`the folder ${entry.id} holds the plugin ${manifest.id}`);
  if (typeof manifest.entry !== "string" || manifest.entry === "") throw new Error(`the manifest of ${entry.id} names no entry`);
  return new URL(manifest.entry, entry.url);
}
