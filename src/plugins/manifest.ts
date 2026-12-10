import { isRecord } from "sclang-rpc";
import { isSlot, SDK_VERSION } from "sclang-rpc-cli/plugin";

import type {
  CatalogEntry,
  ManifestWidget,
  SlotId,
} from "sclang-rpc-cli/plugin";

/** A widget of a manifest, with the URL of its entry. */
export interface ResolvedWidget {
  slot: SlotId;
  title: string;
  url: string;
}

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

function isManifestWidget(widget: unknown): widget is ManifestWidget {
  return (
    isRecord(widget) &&
    isSlot(widget["slot"]) &&
    typeof widget["title"] === "string" &&
    typeof widget["entry"] === "string" &&
    widget["entry"] !== ""
  );
}

/**
 * The widgets of `entry`, from its `manifest`, by their ids, each with the URL of its entry in the folder of the
 * plugin. Throws when the manifest names another version of the contract, another plugin, no widgets, or a widget that
 * is not valid.
 */
export function checkManifest(
  entry: CatalogEntry,
  manifest: unknown,
): Record<string, ResolvedWidget> {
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
  const widgets = fields["widgets"];
  if (!isRecord(widgets)) {
    throw new Error(`the manifest of ${entry.id} names no widgets`);
  }
  return Object.fromEntries(
    Object.entries(widgets).map(([widgetId, widget]) => {
      if (!isManifestWidget(widget)) {
        throw new Error(
          `the manifest of ${entry.id} gives the widget ${widgetId} no slot, title and entry`,
        );
      }
      const { slot, title } = widget;
      return [
        widgetId,
        { slot, title, url: new URL(widget.entry, entry.url).href },
      ];
    }),
  );
}
