import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkPlugin } from "../src/config.ts";
import { GENERATED, writeDefinition } from "../src/definition.ts";
import type { PluginConfig } from "../src/plugin.ts";

/** The folder of a plugin, with a component and main.scd. */
function pluginRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-definition-"));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src/Slider.tsx"), "export default function Slider() { return null; }\n");
  writeFileSync(path.join(root, "main.scd"), "~freq = 440;\n");
  return root;
}

const slider = { id: "a.slider", slot: "panel", title: "A", component: "./src/Slider.tsx" } as const;

/** A configuration with the contribution `slider`, and `more`. */
function plugin(more: Partial<PluginConfig> = {}): PluginConfig {
  return { id: "a", contributions: [slider], ...more };
}

/** The source of the module ./plugin that `config` gives in `root`. */
function generated(root: string, config: PluginConfig): string {
  writeDefinition(root, checkPlugin(config, root));
  return readFileSync(path.join(root, GENERATED), "utf8");
}

test("the generated module imports each component and the text of main", () => {
  const root = pluginRoot();
  const source = generated(root, plugin({ main: "main.scd" }));
  assert.ok(source.includes(`import Component0 from ${JSON.stringify(path.join(root, "src/Slider.tsx"))};`), source);
  assert.ok(source.includes("load: async () => ({ default: Component0 }),"), source);
  assert.ok(source.includes(`import main from ${JSON.stringify(path.join(root, "main.scd"))};`), source);
  assert.match(source, /^ {2}main,$/m);
});

test("without main, the generated module holds no sclang code", () => {
  const source = generated(pluginRoot(), plugin());
  assert.ok(!source.includes("main.scd") && !/^ {2}main,$/m.test(source), source);
});
