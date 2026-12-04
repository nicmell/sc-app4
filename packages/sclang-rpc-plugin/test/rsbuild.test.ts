import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRsbuild } from "@rsbuild/core";
import { DEFINITION, GENERATED, pluginSclangRpc } from "../src/rsbuild.ts";

/** A plugin whose plugin.config.ts exports `config`, with a component and a main.scd. */
function pluginRoot(config: object) {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-plugin-"));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src/index.js"), "");
  writeFileSync(path.join(root, "src/Slider.tsx"), "export default function Slider() { return null; }\n");
  writeFileSync(path.join(root, "main.scd"), "~freq = 440;\n");
  writeFileSync(path.join(root, "plugin.config.ts"), `export default ${JSON.stringify(config)};\n`);
  return root;
}

const slider = { id: "a.slider", slot: "panel", title: "A", component: "./src/Slider.tsx" };

/** Initializes Rsbuild with the plugins of the plugin in `root`, and returns its normalized config. */
async function initialize(root: string) {
  const rsbuild = await createRsbuild({ cwd: root, config: { plugins: [pluginSclangRpc({ root })] } });
  await rsbuild.initConfigs();
  return rsbuild.getNormalizedConfig();
}

test("the generated module loads each component and runs main, and the page imports it as DEFINITION", async () => {
  const root = pluginRoot({ id: "a", name: "plugin_a", contributions: [slider] });
  const config = await initialize(root);
  const source = readFileSync(path.join(root, GENERATED), "utf8");
  assert.ok(source.includes(`import main from ${JSON.stringify(path.join(root, "main.scd"))};`), source);
  assert.ok(source.includes(`import(${JSON.stringify(path.join(root, "src/Slider.tsx"))})`), source);
  assert.ok(source.includes("evaluateOnReady(host.sclang, main,"), source);
  assert.equal((config.resolve.alias as Record<string, string>)[`${DEFINITION}$`], path.join(root, GENERATED));
});

test("with main false, the plugin has no sclang code", async () => {
  const root = pluginRoot({ id: "a", name: "plugin_a", main: false, contributions: [slider] });
  await initialize(root);
  const source = readFileSync(path.join(root, GENERATED), "utf8");
  assert.doesNotMatch(source, /main/);
});

test("the classes of the CSS Modules carry the name of the plugin", async () => {
  const config = await initialize(pluginRoot({ id: "a", name: "plugin_a", contributions: [slider] }));
  assert.equal(config.output.cssModules.localIdentName, "plugin_a__[local]-[hash:base64:6]");
});

test("plugin.config.ts names its problems", async () => {
  const cases: [object, RegExp][] = [
    [{ id: "a", name: "plugin_a", contributions: [{ ...slider, slot: "sidebar" }] }, /names the slot sidebar, and the slots are panel/],
    [{ id: "a", name: "plugin_a", contributions: [slider, slider] }, /the contribution a\.slider appears twice/],
    [{ id: "a", name: "plugin_a", contributions: [{ ...slider, component: "./src/Missing.tsx" }] }, /\.\/src\/Missing\.tsx, does not exist/],
    [{ id: "a", name: "plugin_a", main: "boot.scd", contributions: [] }, /main, boot\.scd, does not exist/],
    [{ id: "a", name: "plugin_a", contributions: [], dev: { wsPort: 0 } }, /dev\.wsPort must be a port number/],
  ];
  for (const [config, problem] of cases) {
    const root = pluginRoot(config);
    await assert.rejects(pluginSclangRpc({ root }), (error: Error) => error.message.startsWith(path.join(root, "plugin.config.ts")) && problem.test(error.message));
  }
});
