import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRsbuild, type RsbuildPlugin, type RsbuildPlugins } from "@rsbuild/core";
import { DEFAULT_SETTINGS, SETTINGS } from "sclang-rpc-bridge/settings";
import { definePlugin, SDK_VERSION } from "../src/index.ts";
import { pluginSclangRpc } from "../src/rsbuild.ts";

/** A new folder with the files that a plugin needs: its entry and its plugin.config.ts. */
function pluginFolder() {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-plugin-"));
  mkdirSync(path.join(cwd, "src"));
  writeFileSync(path.join(cwd, "src/index.js"), "");
  writeFileSync(path.join(cwd, "src/plugin.config.ts"), "export default {};");
  return cwd;
}

/** Initializes Rsbuild with `plugins`, then returns the settings that they expose and the normalized config. */
async function initialize(plugins: RsbuildPlugins) {
  let read: (() => unknown) | undefined;
  const reader: RsbuildPlugin = {
    name: "test:reader",
    setup(api) {
      read = () => api.useExposed(SETTINGS);
    },
  };
  const rsbuild = await createRsbuild({ cwd: pluginFolder(), config: { plugins: [...plugins, reader] } });
  await rsbuild.initConfigs();
  return { settings: read?.(), config: rsbuild.getNormalizedConfig() };
}

test("pluginSclangRpc exposes the settings of the bridge, with the defaults for the missing keys", async () => {
  const { settings } = await initialize(pluginSclangRpc({ name: "plugin_a", wsPort: 4000 }));
  assert.deepEqual(settings, { sclang: DEFAULT_SETTINGS.sclang, wsPort: 4000 });
});

test("pluginSclangRpc refuses an address of sclang without a port", () => {
  assert.throws(() => pluginSclangRpc({ name: "plugin_a", sclang: "127.0.0.1" }), /sclang must be "host:port"/);
});

test("the classes of the CSS Modules carry the name of the plugin", async () => {
  const { config } = await initialize(pluginSclangRpc({ name: "plugin_a" }));
  assert.equal(config.output.cssModules.localIdentName, "plugin_a__[local]-[hash:base64:6]");
});

test("definePlugin adds the version of the contract", () => {
  assert.equal(definePlugin({ id: "a", contributions: [] }).sdkVersion, SDK_VERSION);
});
