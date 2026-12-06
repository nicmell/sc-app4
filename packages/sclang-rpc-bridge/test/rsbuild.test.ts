import assert from "node:assert/strict";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createRsbuild } from "@rsbuild/core";
import type { PluginConfig } from "../src/plugin.ts";
import { pluginSclangRpc } from "../src/rsbuild.ts";
import { pluginConfig, tempDir, writeFiles } from "./helpers.ts";

/** The folder of a plugin, with a component. */
function pluginRoot(t: TestContext) {
  return writeFiles(tempDir(t, "rsbuild"), {
    "src/index.js": "",
    "src/Slider.tsx": "export default function Slider() { return null; }\n",
  });
}

/** Initializes Rsbuild with the plugins of `config` in `root`, and returns its normalized config. */
async function initialize(root: string, config: PluginConfig) {
  const rsbuild = await createRsbuild({ cwd: root, config: { plugins: [pluginSclangRpc(config, { root })] } });
  await rsbuild.initConfigs();
  return rsbuild.getNormalizedConfig();
}

test("the page alone gets SCLANG_RPC_URL, the bridge at bridge.rpcPort", async (t) => {
  const config = await initialize(pluginRoot(t), pluginConfig({ bridge: { rpcPort: 4000 } }));
  assert.equal(config.source.define.SCLANG_RPC_URL, JSON.stringify("ws://127.0.0.1:4000"));
});

test("the classes of the CSS Modules carry the id of the plugin", async (t) => {
  const config = await initialize(pluginRoot(t), pluginConfig());
  assert.equal(config.output.cssModules.localIdentName, "a__[local]-[hash:base64:6]");
});

test("the page alone goes to dist/frontend, next to the library in dist/lib, unless the configuration names a folder", async (t) => {
  assert.equal((await initialize(pluginRoot(t), pluginConfig())).output.distPath.root, "dist/frontend");
  const root = pluginRoot(t);
  const rsbuild = await createRsbuild({ cwd: root, config: { output: { distPath: { root: "out" } }, plugins: [pluginSclangRpc(pluginConfig(), { root })] } });
  await rsbuild.initConfigs();
  assert.equal(rsbuild.getNormalizedConfig().output.distPath.root, "out");
});

test("pluginSclangRpc throws on a configuration that is not valid, with the path of plugin.config.ts", (t) => {
  const root = pluginRoot(t);
  assert.throws(
    () => pluginSclangRpc(pluginConfig({ main: "boot.scd" }), { root }),
    (error: Error) => error.message.startsWith(path.join(root, "plugin.config.ts")) && /main, boot\.scd/.test(error.message),
  );
});
