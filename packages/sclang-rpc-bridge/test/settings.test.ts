import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PLUGIN_CONFIG, readSettings } from "../src/config.ts";
import { DEFAULT_SETTINGS, parseAddress, resolveSettings } from "../src/settings.ts";

const emptyDir = () => mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-settings-"));

test("missing settings take their defaults", () => {
  assert.deepEqual(resolveSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(resolveSettings({ wsPort: 4000 }), { sclang: DEFAULT_SETTINGS.sclang, wsPort: 4000 });
});

test("an address without a port, or a port that is not a port, is an error", () => {
  assert.throws(() => resolveSettings({ sclang: "nowhere" }), /sclang must be "host:port"/);
  assert.throws(() => resolveSettings({ wsPort: 0 }), /wsPort must be a port number/);
  assert.throws(() => resolveSettings({ wsPort: "57131" as unknown as number }), /wsPort must be a port number/);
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

test("an address has a host and a port, and anything else is an error", () => {
  assert.deepEqual(parseAddress("127.0.0.1:57130"), { host: "127.0.0.1", port: 57130 });
  assert.throws(() => parseAddress("127.0.0.1"), /sclang must be "host:port", not "127\.0\.0\.1"/);
  assert.throws(() => parseAddress("127.0.0.1:70000"), /sclang must be "host:port"/);
  assert.throws(() => parseAddress(57120 as unknown as string), /sclang must be "host:port", not 57120/);
});
