import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "@rsbuild/core";
import { SLOTS, type PluginConfig, type SlotId } from "./plugin.ts";
import { resolveSettings, type BridgeConfig, type Settings } from "./settings.ts";

/** The configuration file of a plugin, at its root. Its `bridge` holds the settings of the bridge. */
export const PLUGIN_CONFIG = "plugin.config.ts";

/** The id of a plugin, which names its folder in the app and prefixes the classes of its CSS Modules. */
const PLUGIN_ID = /^[a-z][a-z0-9-]*$/;

/** The configuration of a plugin after its checks, with absolute paths. */
export interface Plugin {
  config: PluginConfig;
  /** The plugin.config.ts of the root, which the errors name and the dev server watches. */
  file: string;
  components: string[];
  main?: string;
  settings: Settings;
}

/** The names of the classes of the CSS Modules of a plugin, after `prefix`. */
export function localIdentName(prefix: string): string {
  return `${prefix}__[local]-[hash:base64:6]`;
}

/**
 * The settings in the `bridge` of `config`, the default export of the plugin.config.ts `file`. Throws with the path of
 * the file, on a setting that is not valid and on the old key `dev`.
 */
export function settingsOf(config: { bridge?: BridgeConfig }, file: string): Settings {
  // An old configuration with dev would get the default port, without a word.
  if ("dev" in config) throw new Error(`${file}: dev is now bridge`);
  const { bridge } = config;
  if (bridge !== undefined && (typeof bridge !== "object" || bridge === null || Array.isArray(bridge))) {
    throw new Error(`${file}: bridge must be an object with sclang, port and lsp, not ${JSON.stringify(bridge)}`);
  }
  for (const old of ["wsPort", "rpcPort"]) {
    if (bridge !== undefined && old in bridge) throw new Error(`${file}: bridge.${old} is now bridge.port`);
  }
  try {
    return resolveSettings(bridge);
  } catch (error) {
    throw new Error(`${file}: bridge.${error instanceof Error ? error.message : error}`);
  }
}

/** Checks `config`, the configuration of the plugin in `root`. Throws with the path of its plugin.config.ts. */
export function checkPlugin(config: PluginConfig, root: string): Plugin {
  const file = path.join(root, PLUGIN_CONFIG);
  const fail = (problem: string): never => {
    throw new Error(`${file}: ${problem}`);
  };
  if (typeof config !== "object" || config === null) fail("the default export of this file must be the configuration of the plugin");
  if (!config.id) fail("id is missing");
  if (!PLUGIN_ID.test(config.id)) {
    fail(`id must be lowercase letters, digits and dashes, with a letter first, not ${JSON.stringify(config.id)}`);
  }
  if (!Array.isArray(config.contributions)) fail("contributions must be a list");
  const ids = new Set<string>();
  const components = config.contributions.map((contribution, index) => {
    if (typeof contribution !== "object" || contribution === null || typeof contribution.id !== "string") {
      fail(`contributions[${index}] must be an object with an id`);
    }
    if (ids.has(contribution.id)) fail(`the contribution ${contribution.id} appears twice`);
    ids.add(contribution.id);
    for (const key of ["title", "component"] as const) {
      if (typeof contribution[key] !== "string") fail(`the ${key} of the contribution ${contribution.id} must be a string`);
    }
    if (!SLOTS.includes(contribution.slot as SlotId)) {
      fail(`the contribution ${contribution.id} names the slot ${contribution.slot}, and the slots are ${SLOTS.join(", ")}`);
    }
    const component = path.resolve(root, contribution.component);
    if (!existsSync(component)) fail(`the component of ${contribution.id}, ${contribution.component}, does not exist`);
    return component;
  });
  let main: string | undefined;
  if (config.main !== undefined) {
    if (typeof config.main !== "string") fail(`main must be a path, not ${JSON.stringify(config.main)}`);
    main = path.resolve(root, config.main);
    if (!existsSync(main)) fail(`main, ${config.main}, does not exist`);
  }
  return { config, file, components, main, settings: settingsOf(config, file) };
}

/**
 * The configuration of the plugin in `root`, after its checks. Throws on a configuration that is not valid, and when
 * the plugin has no plugin.config.ts.
 */
export async function loadPlugin(root: string): Promise<Plugin> {
  const file = path.join(root, PLUGIN_CONFIG);
  if (!existsSync(file)) throw new Error(`${file} does not exist`);
  const { content } = await loadConfig<PluginConfig>({ cwd: root, path: file });
  return checkPlugin(content, root);
}

/** The settings in the `bridge` of the plugin.config.ts of `root`. Without that file, the defaults. */
export async function readSettings(root: string): Promise<Settings> {
  const file = path.join(root, PLUGIN_CONFIG);
  if (!existsSync(file)) return resolveSettings();
  const { content } = await loadConfig<{ bridge?: BridgeConfig }>({ cwd: root, path: file });
  return settingsOf(content, file);
}
