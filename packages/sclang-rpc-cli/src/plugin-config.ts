import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import { loadConfig } from "@rsbuild/core";
import { errorMessage, isRecord } from "sclang-rpc";

/** The configuration file of a plugin, at its root. */
export const PLUGIN_CONFIG = "plugin.config.ts";

/**
 * The id of a plugin, which names its folder in the app and its remote of Module Federation, and prefixes the classes
 * of its CSS Modules.
 */
const PLUGIN_ID = /^[a-z][a-z0-9_]*$/u;

/** What the CLI reads in the configuration of a plugin. */
export interface Plugin {
  id: string;
  /** The folders of `includePaths`, relative to the root, with `/` between their names. */
  includePaths: string[];
  /** The widgets, as plugin.config.ts holds them: `widgetModules` checks them. */
  widgets: unknown;
}

/**
 * Checks the id and the include paths of `config`, the default export of the plugin.config.ts in `root`. Throws with
 * the path of that file.
 */
export function checkPlugin(config: unknown, root: string): Plugin {
  try {
    if (!isRecord(config)) {
      throw new Error(
        "the default export of this file must be the configuration of the plugin",
      );
    }
    return {
      id: checkId(config["id"]),
      includePaths: includeFolders(
        checkIncludePaths(config["includePaths"]),
        root,
      ),
      widgets: config["widgets"],
    };
  } catch (error) {
    throw new Error(
      `${path.join(root, PLUGIN_CONFIG)}: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

function checkId(id: unknown): string {
  if (id === undefined || id === "") {
    throw new Error("id is missing");
  }
  if (typeof id !== "string" || !PLUGIN_ID.test(id)) {
    throw new Error(
      `id must be lowercase letters, digits and underscores, with a letter first, not ${JSON.stringify(id)}`,
    );
  }
  return id;
}

function checkIncludePaths(includePaths: unknown): string[] {
  if (includePaths === undefined) {
    return [];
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
 * The configuration of the plugin in `root`, after the checks of `checkPlugin`. Throws on a configuration that is not
 * valid, and when the plugin has no plugin.config.ts.
 */
export async function loadPlugin(root: string): Promise<Plugin> {
  const file = path.join(root, PLUGIN_CONFIG);
  if (!existsSync(file)) {
    throw new Error(`${file} does not exist`);
  }
  // jiti, the fallback of the loader "auto", runs an import() past the hooks of Node: the probe of widgets.ts sees none.
  const { content } = await loadConfig<unknown>({
    cwd: root,
    path: file,
    loader: "native",
  });
  return checkPlugin(content, root);
}
