import assert from "node:assert/strict";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { checkPlugin, PLUGIN_CONFIG, readSettings } from "../src/config.ts";
import type { PluginConfig } from "../src/plugin.ts";
import { DEFAULT_SETTINGS } from "../src/settings.ts";
import { pluginConfig, slider, tempDir, writeFiles } from "./helpers.ts";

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
    [{ contributions: [] }, /contributions is now widgets/],
    [{ widgets: [null] }, /widgets\[0\] must be an object with an id/],
    [{ widgets: [{ ...slider, component: undefined }] }, /the component of the widget a\.slider must be a string/],
    [{ widgets: [{ ...slider, title: 5 }] }, /the title of the widget a\.slider must be a string/],
    [{ widgets: [{ ...slider, slot: "sidebar" }] }, /names the slot sidebar, and the slots are panel/],
    [{ widgets: [slider, slider] }, /the widget a\.slider appears twice/],
    [{ widgets: [{ ...slider, component: "./src/Missing.tsx" }] }, /\.\/src\/Missing\.tsx, does not exist/],
    [{ main: "boot.scd" }, /main, boot\.scd, does not exist/],
    [{ main: 1 }, /main must be a path, not 1/],
    [{ bridge: { port: 0 } }, /bridge\.port must be a port number/],
    [{ bridge: { lsp: { port: 0 } } }, /bridge\.lsp\.port must be a port number/],
    [{ bridge: "127.0.0.1:57999" }, /bridge must be an object with sclang, port and lsp, not "127\.0\.0\.1:57999"/],
    [{ bridge: [] }, /bridge must be an object with sclang, port and lsp, not \[\]/],
    [{ dev: { port: 4000 } }, /dev is now bridge/],
    [{ bridge: { wsPort: 4000 } }, /bridge\.wsPort is now bridge\.port/],
    [{ bridge: { rpcPort: 4000 } }, /bridge\.rpcPort is now bridge\.port/],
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

test("the settings come from bridge in plugin.config.ts, and without the file from the defaults", async (t) => {
  const dir = tempDir(t, "settings");
  assert.deepEqual(await readSettings(dir), DEFAULT_SETTINGS);
  writeFiles(dir, { [PLUGIN_CONFIG]: "export default { bridge: { port: 4000 } };\n" });
  assert.deepEqual(await readSettings(dir), { ...DEFAULT_SETTINGS, port: 4000 });
});

test("a setting that is not valid gives an error with the path of plugin.config.ts", async (t) => {
  const dir = writeFiles(tempDir(t, "settings"), { [PLUGIN_CONFIG]: 'export default { bridge: { sclang: "nowhere" } };\n' });
  await assert.rejects(readSettings(dir), (error: Error) => error.message.startsWith(`${path.join(dir, PLUGIN_CONFIG)}: bridge.sclang`));
});

test("the old key dev gives an error with the path of plugin.config.ts", async (t) => {
  const dir = writeFiles(tempDir(t, "settings"), { [PLUGIN_CONFIG]: "export default { dev: { port: 4000 } };\n" });
  await assert.rejects(readSettings(dir), new RegExp(`^Error: ${path.join(dir, PLUGIN_CONFIG)}: dev is now bridge$`));
});
