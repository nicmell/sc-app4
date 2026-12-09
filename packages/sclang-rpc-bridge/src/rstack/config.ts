import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import { loadConfig } from "@rsbuild/core";

import { SLOTS } from "../plugin.ts";

import type { PluginConfig } from "../plugin.ts";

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
export function localIdentName(prefix: string): string {
  return `${prefix}__[local]-[hash:base64:6]`;
}

/** Checks `config`, the configuration of the plugin in `root`. Throws with the path of its plugin.config.ts. */
export function checkPlugin(config: PluginConfig, root: string): Plugin {
  const file = path.join(root, PLUGIN_CONFIG);
  function fail(problem: string): never {
    throw new Error(`${file}: ${problem}`);
  }
  if (typeof config !== "object" || config === null) {
    fail(
      "the default export of this file must be the configuration of the plugin",
    );
  }
  if ("bridge" in config || "dev" in config) {
    fail("the bridge is now an option of pluginBridge in rstack.config.ts");
  }
  if ("main" in config) {
    fail(
      "main is gone: list the folders of the sclang code of the plugin in includePaths",
    );
  }
  if (!config.id) {
    fail("id is missing");
  }
  if (!PLUGIN_ID.test(config.id)) {
    fail(
      `id must be lowercase letters, digits and dashes, with a letter first, not ${JSON.stringify(config.id)}`,
    );
  }
  if (!Array.isArray(config.widgets)) {
    fail("widgets must be a list");
  }
  const ids = new Set<string>();
  const components = config.widgets.map((widget, index) => {
    if (
      typeof widget !== "object" ||
      widget === null ||
      typeof widget.id !== "string"
    ) {
      fail(`widgets[${index}] must be an object with an id`);
    }
    if (ids.has(widget.id)) {
      fail(`the widget ${widget.id} appears twice`);
    }
    ids.add(widget.id);
    for (const key of ["title", "component"] as const) {
      if (typeof widget[key] !== "string") {
        fail(`the ${key} of the widget ${widget.id} must be a string`);
      }
    }
    if (!SLOTS.includes(widget.slot)) {
      fail(
        `the widget ${widget.id} names the slot ${widget.slot}, and the slots are ${SLOTS.join(", ")}`,
      );
    }
    const component = path.resolve(root, widget.component);
    if (!existsSync(component)) {
      fail(
        `the component of ${widget.id}, ${widget.component}, does not exist`,
      );
    }
    return component;
  });
  const includePaths: string[] = [];
  /** The real path of each include path, which resolves links and, on macOS, the case of the names. */
  const reals: string[] = [];
  if (config.includePaths !== undefined) {
    if (!Array.isArray(config.includePaths)) {
      fail(
        `includePaths must be a list of folders, not ${JSON.stringify(config.includePaths)}`,
      );
    }
    const entries: unknown[] = config.includePaths;
    for (const entry of entries) {
      if (typeof entry !== "string") {
        fail(`includePaths must hold paths, not ${JSON.stringify(entry)}`);
      }
      const folder = path.resolve(root, entry);
      const relative = path.relative(root, folder);
      if (
        relative === "" ||
        relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
      ) {
        fail(`the include path ${entry} must be a folder inside the plugin`);
      }
      if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
        fail(`the include path ${entry} is not a folder`);
      }
      const real = realpathSync.native(folder);
      const overlap = reals.findIndex(
        (other) =>
          other === real ||
          real.startsWith(other + path.sep) ||
          other.startsWith(real + path.sep),
      );
      if (overlap >= 0) {
        fail(
          `the include paths ${includePaths[overlap]} and ${entry} overlap: sclang would compile their classes twice`,
        );
      }
      includePaths.push(relative.split(path.sep).join("/"));
      reals.push(real);
    }
  }
  return { config, components, includePaths };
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
  const { content } = await loadConfig<PluginConfig>({ cwd: root, path: file });
  return checkPlugin(content, root);
}
