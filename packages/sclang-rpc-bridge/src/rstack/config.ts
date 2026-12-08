import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "@rsbuild/core";
import { SLOTS, type PluginConfig, type SlotId } from "../plugin.ts";

/** The configuration file of a plugin, at its root. */
export const PLUGIN_CONFIG = "plugin.config.ts";

/** The id of a plugin, which names its folder in the app and prefixes the classes of its CSS Modules. */
const PLUGIN_ID = /^[a-z][a-z0-9-]*$/;

/** The configuration of a plugin after its checks, with absolute paths. */
export interface Plugin {
  config: PluginConfig;
  components: string[];
  main?: string;
}

/** The names of the classes of the CSS Modules of a plugin, after `prefix`. */
export function localIdentName(prefix: string): string {
  return `${prefix}__[local]-[hash:base64:6]`;
}

/** Checks `config`, the configuration of the plugin in `root`. Throws with the path of its plugin.config.ts. */
export function checkPlugin(config: PluginConfig, root: string): Plugin {
  const file = path.join(root, PLUGIN_CONFIG);
  const fail = (problem: string): never => {
    throw new Error(`${file}: ${problem}`);
  };
  if (typeof config !== "object" || config === null) fail("the default export of this file must be the configuration of the plugin");
  // The bridge of an old configuration would otherwise keep its defaults, without a word.
  if ("bridge" in config || "dev" in config) fail("the bridge is now an option of pluginBridge in rstack.config.ts");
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
  return { config, components, main };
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
