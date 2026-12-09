import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import { loadConfig } from "@rsbuild/core";
import { errorMessage, isRecord } from "sclang-rpc";

import { isSlot, SLOTS } from "../plugin.ts";

import type { PluginConfig, WidgetConfig } from "../plugin.ts";

/** The configuration file of a plugin, at its root. */
export const PLUGIN_CONFIG = "plugin.config.ts";

/** The id of a plugin, which names its folder in the app and prefixes the classes of its CSS Modules. */
const PLUGIN_ID = /^[a-z][a-z0-9-]*$/u;

/** The configuration of a plugin after its checks: the absolute paths of its components, and its include paths. */
export interface Plugin {
  config: PluginConfig;
  components: string[];
  /** The folders of `includePaths`, relative to the root, with `/` between their names. */
  includePaths: string[];
}

/** The names of the classes of the CSS Modules of a plugin, after `prefix`. */
export function localIdentifierName(prefix: string): string {
  return `${prefix}__[local]-[hash:base64:6]`;
}

/** Checks `config`, the default export of the plugin.config.ts in `root`. Throws with the path of that file. */
export function checkPlugin(config: unknown, root: string): Plugin {
  try {
    const checked = checkConfig(config);
    return {
      config: checked,
      components: checked.widgets.map((widget) => componentOf(widget, root)),
      includePaths: includeFolders(checked.includePaths ?? [], root),
    };
  } catch (error) {
    throw new Error(
      `${path.join(root, PLUGIN_CONFIG)}: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

/** `config` as the configuration of a plugin. Throws on its first field that is not valid. */
function checkConfig(config: unknown): PluginConfig {
  if (!isRecord(config)) {
    throw new Error(
      "the default export of this file must be the configuration of the plugin",
    );
  }
  if ("bridge" in config || "dev" in config) {
    throw new Error(
      "the bridge is now an option of pluginBridge in rstack.config.ts",
    );
  }
  if ("main" in config) {
    throw new Error(
      "main is gone: list the folders of the sclang code of the plugin in includePaths",
    );
  }
  const id = checkId(config["id"]);
  const widgets = checkWidgets(config["widgets"]);
  const includePaths = checkIncludePaths(config["includePaths"]);
  return includePaths === undefined
    ? { id, widgets }
    : { id, widgets, includePaths };
}

function checkId(id: unknown): string {
  if (id === undefined || id === "") {
    throw new Error("id is missing");
  }
  if (typeof id !== "string" || !PLUGIN_ID.test(id)) {
    throw new Error(
      `id must be lowercase letters, digits and dashes, with a letter first, not ${JSON.stringify(id)}`,
    );
  }
  return id;
}

function checkWidgets(widgets: unknown): WidgetConfig[] {
  if (!Array.isArray(widgets)) {
    throw new TypeError("widgets must be a list");
  }
  const ids = new Set<string>();
  return widgets.map((widget: unknown, index) => {
    if (!isRecord(widget) || typeof widget["id"] !== "string") {
      throw new Error(`widgets[${index}] must be an object with an id`);
    }
    const { id, title, component, slot } = widget;
    if (ids.has(id)) {
      throw new Error(`the widget ${id} appears twice`);
    }
    ids.add(id);
    if (typeof title !== "string") {
      throw new TypeError(`the title of the widget ${id} must be a string`);
    }
    if (typeof component !== "string") {
      throw new TypeError(`the component of the widget ${id} must be a string`);
    }
    if (!isSlot(slot)) {
      throw new Error(
        `the widget ${id} names the slot ${String(slot)}, and the slots are ${SLOTS.join(", ")}`,
      );
    }
    return { id, slot, title, component };
  });
}

function checkIncludePaths(includePaths: unknown): string[] | undefined {
  if (includePaths === undefined) {
    return undefined;
  }
  if (!Array.isArray(includePaths)) {
    throw new TypeError(
      `includePaths must be a list of folders, not ${JSON.stringify(includePaths)}`,
    );
  }
  return includePaths.map((entry: unknown) => {
    if (typeof entry !== "string") {
      throw new TypeError(
        `includePaths must hold paths, not ${JSON.stringify(entry)}`,
      );
    }
    return entry;
  });
}

/** The absolute path of the component of `widget`, which must exist. */
function componentOf(widget: WidgetConfig, root: string): string {
  const component = path.resolve(root, widget.component);
  if (!existsSync(component)) {
    throw new Error(
      `the component of ${widget.id}, ${widget.component}, does not exist`,
    );
  }
  return component;
}

/**
 * The folders of `includePaths`, relative to `root`, with `/` between their names. Throws on a path outside the plugin,
 * on a path that is not a folder, and on two paths that overlap.
 */
function includeFolders(includePaths: string[], root: string): string[] {
  /** The folder of each include path so far, by its real path, which resolves links and, on macOS, the case of the names. */
  const folders = new Map<string, string>();
  return includePaths.map((entry) => {
    const folder = path.resolve(root, entry);
    const relative = path.relative(root, folder);
    if (
      relative === "" ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new Error(
        `the include path ${entry} must be a folder inside the plugin`,
      );
    }
    if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) {
      throw new Error(`the include path ${entry} is not a folder`);
    }
    const real = realpathSync.native(folder);
    for (const [other, otherFolder] of folders) {
      if (
        other === real ||
        real.startsWith(other + path.sep) ||
        other.startsWith(real + path.sep)
      ) {
        throw new Error(
          `the include paths ${otherFolder} and ${entry} overlap: sclang would compile their classes twice`,
        );
      }
    }
    const checked = relative.split(path.sep).join("/");
    folders.set(real, checked);
    return checked;
  });
}

/**
 * The configuration of the plugin in `root`, after its checks. Throws on a configuration that is not valid, and when
 * the plugin has no plugin.config.ts.
 */
export async function loadPlugin(root: string): Promise<Plugin> {
  const file = path.join(root, PLUGIN_CONFIG);
  if (!existsSync(file)) {
    throw new Error(`${file} does not exist`);
  }
  const { content } = await loadConfig<unknown>({ cwd: root, path: file });
  return checkPlugin(content, root);
}
