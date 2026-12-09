import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { checkPlugin } from "../../src/rstack/config.ts";
import { GENERATED, writeDefinition } from "../../src/rstack/definition.ts";
import { pluginConfig, temporaryFolder, writeFiles } from "../helpers.ts";

import type { PluginConfig } from "../../src/plugin.ts";
import type { TestContext } from "node:test";

/** The folder of a plugin, with a component and a folder of sclang classes. */
function pluginRoot(t: TestContext) {
  return writeFiles(temporaryFolder(t, "definition"), {
    "src/Slider.tsx": "export default function Slider() { return null; }\n",
    "sclang/classes/A.sc": "A {}\n",
  });
}

/** The source of the module ./plugin that `config` gives in `root`. */
function generated(root: string, config: PluginConfig): string {
  writeDefinition(root, checkPlugin(config, root));
  return readFileSync(path.join(root, GENERATED), "utf8");
}

test("the generated module imports each component", (t) => {
  const root = pluginRoot(t);
  const source = generated(root, pluginConfig());
  const component = JSON.stringify(path.join(root, "src/Slider.tsx"));
  assert.ok(source.includes(`import Component0 from ${component};`), source);
  assert.ok(
    source.includes("load: async () => ({ default: Component0 }),"),
    source,
  );
});

test("the include paths stay out of the generated module: the app reads them in the manifest", (t) => {
  const root = pluginRoot(t);
  const source = generated(root, pluginConfig({ includePaths: ["sclang"] }));
  assert.ok(
    !source.includes("includePaths") &&
      !source.includes(path.join(root, "sclang")),
    source,
  );
});
