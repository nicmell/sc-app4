import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRsbuild } from "@rsbuild/core";
import type { PluginConfig } from "../src/plugin.ts";
import { pluginSclangRpc } from "../src/rsbuild.ts";

/** The folder of a plugin, with a component. */
function pluginRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-plugin-"));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src/index.js"), "");
  writeFileSync(path.join(root, "src/Slider.tsx"), "export default function Slider() { return null; }\n");
  return root;
}

const slider = { id: "a.slider", slot: "panel", title: "A", component: "./src/Slider.tsx" } as const;

/** A configuration with the contribution `slider`, and `more`. */
function plugin(more: Partial<PluginConfig> = {}): PluginConfig {
  return { id: "a", contributions: [slider], ...more };
}

/** Initializes Rsbuild with the plugins of `config` in `root`, and returns its normalized config. */
async function initialize(root: string, config: PluginConfig) {
  const rsbuild = await createRsbuild({ cwd: root, config: { plugins: [pluginSclangRpc(config, { root })] } });
  await rsbuild.initConfigs();
  return rsbuild.getNormalizedConfig();
}

test("the page alone gets SCLANG_RPC_URL, the bridge at bridge.wsPort", async () => {
  const config = await initialize(pluginRoot(), plugin({ bridge: { wsPort: 4000 } }));
  assert.equal(config.source.define.SCLANG_RPC_URL, JSON.stringify("ws://127.0.0.1:4000"));
});

test("the classes of the CSS Modules carry the id of the plugin", async () => {
  const config = await initialize(pluginRoot(), plugin());
  assert.equal(config.output.cssModules.localIdentName, "a__[local]-[hash:base64:6]");
});

test("the page alone goes to dist/frontend, next to the library in dist/lib, unless the configuration names a folder", async () => {
  assert.equal((await initialize(pluginRoot(), plugin())).output.distPath.root, "dist/frontend");
  const root = pluginRoot();
  const rsbuild = await createRsbuild({ cwd: root, config: { output: { distPath: { root: "out" } }, plugins: [pluginSclangRpc(plugin(), { root })] } });
  await rsbuild.initConfigs();
  assert.equal(rsbuild.getNormalizedConfig().output.distPath.root, "out");
});

test("pluginSclangRpc throws on a configuration that is not valid, with the path of plugin.config.ts", () => {
  const root = pluginRoot();
  assert.throws(
    () => pluginSclangRpc(plugin({ main: "boot.scd" }), { root }),
    (error: Error) => error.message.startsWith(path.join(root, "plugin.config.ts")) && /main, boot\.scd/.test(error.message),
  );
});
