import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkPlugin, loadPlugin, PLUGIN_CONFIG, readSettings } from "../src/config.ts";
import type { PluginConfig } from "../src/plugin.ts";
import { DEFAULT_SETTINGS } from "../src/settings.ts";

/** The folder of a plugin, with a component and main.scd. */
function pluginRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-config-"));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src/Slider.tsx"), "export default function Slider() { return null; }\n");
  writeFileSync(path.join(root, "main.scd"), "~freq = 440;\n");
  return root;
}

const emptyDir = () => mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-settings-"));

const slider = { id: "a.slider", slot: "panel", title: "A", component: "./src/Slider.tsx" } as const;

/** A configuration with the contribution `slider`, and `more`. */
function plugin(more: Partial<PluginConfig> = {}): PluginConfig {
  return { id: "a", contributions: [slider], ...more };
}

test("the configuration names its problems, with the path of plugin.config.ts", () => {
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
    [{ bridge: { wsPort: 0 } }, /bridge\.wsPort must be a port number/],
    [{ dev: { wsPort: 4000 } }, /dev is now bridge/],
  ];
  for (const [more, problem] of cases) {
    const root = pluginRoot();
    assert.throws(
      () => checkPlugin(plugin(more as Partial<PluginConfig>), root),
      (error: Error) => error.message.startsWith(path.join(root, "plugin.config.ts")) && problem.test(error.message),
      JSON.stringify(more),
    );
  }
});

test("a plugin without plugin.config.ts gives an error with its path", async () => {
  const root = emptyDir();
  await assert.rejects(loadPlugin(root), { message: `${path.join(root, PLUGIN_CONFIG)} does not exist` });
});

test("the settings come from bridge in plugin.config.ts, and without the file from the defaults", async () => {
  const dir = emptyDir();
  assert.deepEqual(await readSettings(dir), DEFAULT_SETTINGS);
  writeFileSync(path.join(dir, PLUGIN_CONFIG), "export default { bridge: { wsPort: 4000 } };\n");
  assert.deepEqual(await readSettings(dir), { sclang: DEFAULT_SETTINGS.sclang, wsPort: 4000 });
});

test("a setting that is not valid gives an error with the path of plugin.config.ts", async () => {
  const dir = emptyDir();
  writeFileSync(path.join(dir, PLUGIN_CONFIG), 'export default { bridge: { sclang: "nowhere" } };\n');
  await assert.rejects(readSettings(dir), (error: Error) => error.message.startsWith(`${path.join(dir, PLUGIN_CONFIG)}: bridge.sclang`));
});

test("the old key dev gives an error with the path of plugin.config.ts", async () => {
  const dir = emptyDir();
  writeFileSync(path.join(dir, PLUGIN_CONFIG), "export default { dev: { wsPort: 4000 } };\n");
  await assert.rejects(readSettings(dir), new RegExp(`^Error: ${path.join(dir, PLUGIN_CONFIG)}: dev is now bridge$`));
});
