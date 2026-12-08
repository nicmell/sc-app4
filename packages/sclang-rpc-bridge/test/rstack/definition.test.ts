import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { checkPlugin } from "../../src/rstack/config.ts";
import { GENERATED, writeDefinition } from "../../src/rstack/definition.ts";
import type { PluginConfig } from "../../src/plugin.ts";
import { pluginConfig, tempDir, writeFiles } from "../helpers.ts";

/** The folder of a plugin, with a component and main.scd. */
function pluginRoot(t: TestContext) {
  return writeFiles(tempDir(t, "definition"), {
    "src/Slider.tsx": "export default function Slider() { return null; }\n",
    "main.scd": "~freq = 440;\n",
  });
}

/** The source of the module ./plugin that `config` gives in `root`. */
function generated(root: string, config: PluginConfig): string {
  writeDefinition(root, checkPlugin(config, root));
  return readFileSync(path.join(root, GENERATED), "utf8");
}

test("the generated module imports each component and the text of main", (t) => {
  const root = pluginRoot(t);
  const source = generated(root, pluginConfig({ main: "main.scd" }));
  assert.ok(source.includes(`import Component0 from ${JSON.stringify(path.join(root, "src/Slider.tsx"))};`), source);
  assert.ok(source.includes("load: async () => ({ default: Component0 }),"), source);
  assert.ok(source.includes(`import main from ${JSON.stringify(path.join(root, "main.scd"))};`), source);
  assert.match(source, /^ {2}main,$/m);
});

test("without main, the generated module holds no sclang code", (t) => {
  const source = generated(pluginRoot(t), pluginConfig());
  assert.ok(!source.includes("main.scd") && !/^ {2}main,$/m.test(source), source);
});
