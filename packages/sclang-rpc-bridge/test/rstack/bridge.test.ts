import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createRsbuild, type RsbuildPlugin } from "@rsbuild/core";
import { createRslib } from "@rslib/core";
import { DEFAULT_SETTINGS } from "../../src/bridge/settings.ts";
import { pluginBridge } from "../../src/rstack/bridge.ts";
import { freePort, statusAt, tempDir, writeFiles } from "../helpers.ts";

/** The folder of a page, with its entry. */
function pageRoot(t: TestContext) {
  return writeFiles(tempDir(t, "rstack-bridge"), { "src/index.js": "" });
}

/** The Rsbuild of the page in `root` with `plugin`, whose dev server takes a free port. */
async function pageRsbuild(root: string, plugin: RsbuildPlugin) {
  return createRsbuild({
    cwd: root,
    config: { plugins: [plugin], server: { port: await freePort(), strictPort: true }, logLevel: "warn" },
  });
}

test("the page gets SCLANG_RPC_URL, the URL of the bridge at wsPort, or at the default port", async (t) => {
  const root = pageRoot(t);
  const url = async (plugin: RsbuildPlugin) => {
    const rsbuild = await pageRsbuild(root, plugin);
    await rsbuild.initConfigs();
    return rsbuild.getNormalizedConfig().source.define.SCLANG_RPC_URL;
  };
  assert.equal(await url(pluginBridge({ wsPort: 4000 })), JSON.stringify("ws://127.0.0.1:4000"));
  assert.equal(await url(pluginBridge()), JSON.stringify(`ws://127.0.0.1:${DEFAULT_SETTINGS.wsPort}`));
});

test("the bridge listens while the dev server runs, and its port is free after the close", async (t) => {
  const wsPort = await freePort();
  const rsbuild = await pageRsbuild(pageRoot(t), pluginBridge({ sclang: "127.0.0.1:57999", wsPort }));
  const { server } = await rsbuild.startDevServer();
  assert.equal(await statusAt(wsPort), 426);
  await server.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("after the close, a new dev server with a new plugin takes the port of the bridge again, as in a restart", async (t) => {
  const root = pageRoot(t);
  const wsPort = await freePort();
  for (let run = 0; run < 2; run++) {
    const { server } = await (await pageRsbuild(root, pluginBridge({ wsPort }))).startDevServer();
    assert.equal(await statusAt(wsPort), 426, `run ${run}`);
    await server.close();
  }
});

test("a build starts no bridge", async (t) => {
  const wsPort = await freePort();
  const rsbuild = await pageRsbuild(pageRoot(t), pluginBridge({ wsPort }));
  await (await rsbuild.build()).close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("an option that is not valid throws, with the name of the plugin", () => {
  assert.throws(() => pluginBridge({ wsPort: 0 }), { message: "pluginBridge: wsPort must be a port number, not 0" });
  assert.throws(() => pluginBridge({ sclang: "nowhere" }), { message: 'pluginBridge: sclang must be "host:port", not "nowhere"' });
});

test("in Rslib, pluginBridge throws: it goes in define.app()", async (t) => {
  const root = pageRoot(t);
  await assert.rejects(
    async () => (await createRslib({ cwd: root, config: { plugins: [pluginBridge()], logLevel: "warn" } })).build(),
    /pluginBridge serves the page alone: it goes in define\.app\(\), not in define\.lib\(\)/,
  );
});
