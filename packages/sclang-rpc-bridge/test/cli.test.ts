import assert from "node:assert/strict";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { PLUGIN_CONFIG } from "../src/rstack/config.ts";
import { startDev } from "../src/dev.ts";
import { freePort, statusAt, tempDir, waitFor, writeFiles } from "./helpers.ts";

/** The plugin.config.ts of a plugin whose bridge listens on `wsPort`, for writeFiles. */
function configFile(wsPort: number) {
  return { [PLUGIN_CONFIG]: `export default { bridge: { wsPort: ${wsPort} } };\n` };
}

/**
 * A plugin with its dev server on `port` and its bridge on `wsPort`. Its rsbuild.config.mjs restarts the server
 * when plugin.config.ts changes, as pluginSclangRpc does.
 */
function pluginDir(t: TestContext, wsPort: number, port: number) {
  const dir = tempDir(t, "cli");
  const watched = JSON.stringify(path.join(dir, PLUGIN_CONFIG));
  return writeFiles(dir, {
    "src/index.js": "",
    ...configFile(wsPort),
    "rsbuild.config.mjs": `export default { server: { port: ${port}, strictPort: true }, dev: { watchFiles: [{ paths: ${watched}, type: "reload-server" }] } };\n`,
  });
}

test("dev runs the bridge while its dev server runs", async (t) => {
  const wsPort = await freePort();
  const dev = await startDev(pluginDir(t, wsPort, await freePort()), true);
  assert.equal(await statusAt(wsPort), 426);
  await dev.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("dev without the bridge leaves the port of the WebSocket free", async (t) => {
  const wsPort = await freePort();
  const dev = await startDev(pluginDir(t, wsPort, await freePort()), false);
  assert.equal(await statusAt(wsPort), undefined);
  await dev.close();
});

test("a change of plugin.config.ts restarts the dev server, and the bridge on its new port", async (t) => {
  const [before, after] = [await freePort(), await freePort()];
  const dir = pluginDir(t, before, await freePort());
  const dev = await startDev(dir, true);
  assert.equal(await statusAt(before), 426);
  writeFiles(dir, configFile(after));
  assert.ok(await waitFor(async () => (await statusAt(after)) === 426), "the bridge did not move to the new port");
  assert.equal(await statusAt(before), undefined);
  await dev.close();
  assert.equal(await statusAt(after), undefined);
});
