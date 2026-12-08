import assert from "node:assert/strict";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { checkPlugin } from "../../src/rstack/config.ts";
import type { PluginConfig } from "../../src/plugin.ts";
import { pluginConfig, slider, tempDir, writeFiles } from "../helpers.ts";

/** The folder of a plugin, with a component and main.scd. */
function pluginRoot(t: TestContext) {
  return writeFiles(tempDir(t, "config"), {
    "src/Slider.tsx": "export default function Slider() { return null; }\n",
    "main.scd": "~freq = 440;\n",
  });
}

test("the configuration names its problems, with the path of plugin.config.ts", (t) => {
  const cases: [object, RegExp][] = [
    [{ id: "" }, /id is missing/],
    [{ id: "A" }, /id must be lowercase letters, digits and dashes, with a letter first, not "A"/],
    [{ id: "1a" }, /id must be lowercase letters/],
    [{ id: "a b" }, /id must be lowercase letters/],
    [{ contributions: [null] }, /contributions\[0\] must be an object with an id/],
    [{ contributions: [{ ...slider, component: undefined }] }, /the component of the contribution a\.slider must be a string/],
    [{ contributions: [{ ...slider, title: 5 }] }, /the title of the contribution a\.slider must be a string/],
    [{ contributions: [{ ...slider, slot: "sidebar" }] }, /names the slot sidebar, and the slots are panel/],
    [{ contributions: [slider, slider] }, /the contribution a\.slider appears twice/],
    [{ contributions: [{ ...slider, component: "./src/Missing.tsx" }] }, /\.\/src\/Missing\.tsx, does not exist/],
    [{ main: "boot.scd" }, /main, boot\.scd, does not exist/],
    [{ main: 1 }, /main must be a path, not 1/],
    [{ bridge: { wsPort: 4000 } }, /the bridge is now an option of pluginBridge in rstack\.config\.ts/],
    [{ dev: { wsPort: 4000 } }, /the bridge is now an option of pluginBridge in rstack\.config\.ts/],
  ];
  for (const [more, problem] of cases) {
    const root = pluginRoot(t);
    assert.throws(
      () => checkPlugin(pluginConfig(more as Partial<PluginConfig>), root),
      (error: Error) => error.message.startsWith(path.join(root, "plugin.config.ts")) && problem.test(error.message),
      JSON.stringify(more),
    );
  }
});
