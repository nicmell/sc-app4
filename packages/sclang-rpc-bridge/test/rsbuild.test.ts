import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRsbuild } from "@rsbuild/core";
import type { PluginConfig } from "../src/plugin.ts";
import { GENERATED, pluginSclangRpc } from "../src/rsbuild.ts";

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
  return { id: "a", name: "plugin_a", contributions: [slider], ...more };
}

/** Initializes Rsbuild with the plugins of `config` in `root`, and returns its normalized config. */
async function initialize(root: string, config: PluginConfig) {
  const rsbuild = await createRsbuild({ cwd: root, config: { plugins: [pluginSclangRpc(config, { root })] } });
  await rsbuild.initConfigs();
  return rsbuild.getNormalizedConfig();
}

test("the generated module loads each component, and holds the text of main", async () => {
  const root = pluginRoot();
  writeFileSync(path.join(root, "main.scd"), "~freq = 440;\n");
  await initialize(root, plugin({ main: "main.scd" }));
  const source = readFileSync(path.join(root, GENERATED), "utf8");
  assert.ok(source.includes(`import(${JSON.stringify(path.join(root, "src/Slider.tsx"))})`), source);
  assert.ok(source.includes(`import main from ${JSON.stringify(path.join(root, "main.scd"))};`), source);
  assert.match(source, /^ {2}main,$/m);
});

test("without main, the generated module holds no sclang code", async () => {
  const root = pluginRoot();
  writeFileSync(path.join(root, "main.scd"), "~freq = 440;\n");
  await initialize(root, plugin());
  const source = readFileSync(path.join(root, GENERATED), "utf8");
  assert.ok(!source.includes("main.scd") && !/^ {2}main,$/m.test(source), source);
});

test("the page alone gets SCLANG_RPC_URL, the bridge at dev.wsPort", async () => {
  const config = await initialize(pluginRoot(), plugin({ dev: { wsPort: 4000 } }));
  assert.equal(config.source.define.SCLANG_RPC_URL, JSON.stringify("ws://127.0.0.1:4000"));
});

test("the classes of the CSS Modules carry the name of the plugin", async () => {
  const config = await initialize(pluginRoot(), plugin());
  assert.equal(config.output.cssModules.localIdentName, "plugin_a__[local]-[hash:base64:6]");
});

test("the configuration names its problems, with the path of plugin.config.ts", () => {
  const cases: [object, RegExp][] = [
    [{ contributions: [{ ...slider, slot: "sidebar" }] }, /names the slot sidebar, and the slots are panel/],
    [{ contributions: [slider, slider] }, /the contribution a\.slider appears twice/],
    [{ contributions: [{ ...slider, component: "./src/Missing.tsx" }] }, /\.\/src\/Missing\.tsx, does not exist/],
    [{ main: "boot.scd" }, /main, boot\.scd, does not exist/],
    [{ dev: { wsPort: 0 } }, /dev\.wsPort must be a port number/],
  ];
  for (const [more, problem] of cases) {
    const root = pluginRoot();
    assert.throws(
      () => pluginSclangRpc(plugin(more as Partial<PluginConfig>), { root }),
      (error: Error) => error.message.startsWith(path.join(root, "plugin.config.ts")) && problem.test(error.message),
    );
  }
});
