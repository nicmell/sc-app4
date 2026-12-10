import assert from "node:assert/strict";
import { existsSync, symlinkSync } from "node:fs";
import path from "node:path";

import { test } from "@rstest/core";

import { checkPlugin } from "../../src/rsbuild/config.ts";
import {
  pluginConfig,
  slider,
  temporaryFolder,
  writeFiles,
} from "../helpers.ts";

/** The folder of a plugin, with a component and a folder of sclang classes. */
function pluginRoot() {
  return writeFiles(temporaryFolder("config"), {
    "src/Slider.tsx": "export default function Slider() { return null; }\n",
    "sclang/classes/A.sc": "A {}\n",
  });
}

test("a bad id, an unknown slot, a widget twice, and include paths outside the plugin or that overlap are errors", () => {
  const cases: object[] = [
    { id: "a b" },
    { widgets: [{ ...slider, slot: "sidebar" }] },
    { widgets: [slider, slider] },
    { includePaths: ["."] },
    { includePaths: [".."] },
    { includePaths: ["sclang", "sclang/classes"] },
    { includePaths: ["sclang", "./sclang/"] },
  ];
  for (const more of cases) {
    const root = pluginRoot();
    assert.throws(
      () => checkPlugin(pluginConfig(more), root),
      Error,
      JSON.stringify(more),
    );
  }
});

test("two include paths that reach one folder through a link, or another case of its name, overlap", (context) => {
  const root = pluginRoot();
  symlinkSync(path.join(root, "sclang"), path.join(root, "linked"));
  assert.throws(
    () =>
      checkPlugin(
        pluginConfig({ includePaths: ["sclang", "linked/classes"] }),
        root,
      ),
    Error,
  );
  if (!existsSync(path.join(root, "SCLANG"))) {
    // A file system that tells the case of the names apart has no such overlap.
    context.skip();
    return;
  }
  assert.throws(
    () =>
      checkPlugin(
        pluginConfig({ includePaths: ["sclang", "Sclang/classes"] }),
        root,
      ),
    Error,
  );
});

test("the include paths come out relative to the root, with / between their names", () => {
  const root = writeFiles(pluginRoot(), { "lib/sc/B.sc": "B {}\n" });
  assert.deepEqual(
    checkPlugin(pluginConfig({ includePaths: ["./sclang/", "lib/sc"] }), root)
      .includePaths,
    ["sclang", "lib/sc"],
  );
  assert.deepEqual(checkPlugin(pluginConfig(), root).includePaths, []);
});
