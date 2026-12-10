import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { errorMessage, isRecord } from "sclang-rpc";
import { DEFAULT_SETTINGS, resolveSettings } from "sclang-rpc-bridge";

import type { Settings } from "sclang-rpc-bridge";

/** The file of the settings of the bridge of a plugin, at its root. */
export const BRIDGE_CONFIG = "bridge.config.json";

const KEYS = Object.keys(DEFAULT_SETTINGS);

/**
 * The settings of the bridge of the plugin in `root`, from its bridge.config.json, with the defaults for the missing
 * keys. A plugin without the file gets the defaults. Throws with the path of the file on JSON that is not valid, on a
 * key that the bridge does not know, and on a value that is not valid.
 */
export function readBridgeConfig(root: string): Settings {
  const file = path.join(root, BRIDGE_CONFIG);
  if (!existsSync(file)) {
    return resolveSettings();
  }
  try {
    const config: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(config)) {
      throw new Error("the file must hold an object");
    }
    const unknown = Object.keys(config).filter((key) => !KEYS.includes(key));
    if (unknown.length > 0) {
      throw new Error(
        `the bridge has no setting ${unknown.join(", ")}, only ${KEYS.join(", ")}`,
      );
    }
    return resolveSettings(config);
  } catch (error) {
    throw new Error(`${file}: ${errorMessage(error)}`, { cause: error });
  }
}
