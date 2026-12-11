import { isJsonObject, isRecord } from "sclang-rpc";
import {
  isWidgetField,
  RESERVED_PROPS,
  SDK_VERSION,
} from "sclang-rpc-cli/plugin";

import type { CatalogEntry, ManifestWidget } from "sclang-rpc-cli/plugin";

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

/** Whether `props` holds a name that the app keeps for itself. */
function hasReservedName(props: Record<string, unknown>): boolean {
  return RESERVED_PROPS.some((name) => Object.hasOwn(props, name));
}

function isManifestWidget(widget: unknown): widget is ManifestWidget {
  if (!isRecord(widget)) {
    return false;
  }
  const fields = widget["fields"];
  const defaultProps = widget["defaultProps"];
  return (
    typeof widget["title"] === "string" &&
    isRecord(fields) &&
    Object.values(fields).every((value) => isWidgetField(value)) &&
    !hasReservedName(fields) &&
    isJsonObject(defaultProps) &&
    !hasReservedName(defaultProps)
  );
}

/** The field `key` of `value`, when `value` is an object. */
function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/**
 * The widgets of `entry`, by their ids, from the data of the app in its mf-manifest.json `manifest`. Throws when the
 * manifest names another version of the contract, another plugin, no widgets, or a widget that is not valid.
 */
export function checkManifest(
  entry: CatalogEntry,
  manifest: unknown,
): Record<string, ManifestWidget> {
  const app = field(field(manifest, "metaData"), "scApp");
  const sdkVersion = field(app, "sdkVersion");
  if (sdkVersion !== SDK_VERSION) {
    const built =
      sdkVersion === undefined
        ? "no version"
        : `version ${JSON.stringify(sdkVersion)}`;
    throw new Error(
      `${entry.id} is built for ${built} of the contract, and the app has version ${SDK_VERSION}`,
    );
  }
  const name = field(manifest, "name");
  if (name !== entry.id) {
    throw new Error(`the folder ${entry.id} holds the plugin ${String(name)}`);
  }
  const widgets = field(app, "widgets");
  if (!isRecord(widgets)) {
    throw new Error(`the manifest of ${entry.id} names no widgets`);
  }
  return Object.fromEntries(
    Object.entries(widgets).map(([widgetId, widget]) => {
      if (!isManifestWidget(widget)) {
        throw new Error(
          `the manifest of ${entry.id} gives the widget ${widgetId} no valid title, fields and default props`,
        );
      }
      const { title, fields, defaultProps } = widget;
      return [widgetId, { title, fields, defaultProps }];
    }),
  );
}
