import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { createRsbuild, type RsbuildConfig, type RsbuildPlugin } from "@rsbuild/core";
import { createRslib } from "@rslib/core";
import { DEFAULT_SETTINGS } from "../../src/bridge/settings.ts";
import { pluginBridge } from "../../src/rstack/bridge.ts";
import { freePort, statusAt, tempDir, writeFiles } from "../helpers.ts";

/** The folder of a page, with its entry. */
function pageRoot(t: TestContext) {
  return writeFiles(tempDir(t, "rstack-bridge"), { "src/index.js": "" });
}

/** The Rsbuild of the page in `root` with `plugin`, whose dev server takes a free port, with `more` over its configuration. */
async function pageRsbuild(root: string, plugin: RsbuildPlugin, more: RsbuildConfig = {}) {
  return createRsbuild({
    cwd: root,
    config: { plugins: [plugin], server: { port: await freePort(), strictPort: true }, logLevel: "warn", ...more },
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

test("a dev server that fails before it listens starts no bridge, so that its next start finds the port free", async (t) => {
  const wsPort = await freePort();
  const rsbuild = await pageRsbuild(pageRoot(t), pluginBridge({ wsPort }), { html: { template: "./missing.html" }, logLevel: "silent" });
  await assert.rejects(rsbuild.startDevServer());
  assert.equal(await statusAt(wsPort), undefined);
});

test("a port of the bridge in use stops the start of the dev server, which closes", async (t) => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const port = await freePort();
    const plugin = pluginBridge({ wsPort: (holder.address() as AddressInfo).port });
    const rsbuild = await pageRsbuild(pageRoot(t), plugin, { server: { port, strictPort: true }, logLevel: "silent" });
    await assert.rejects(rsbuild.startDevServer(), /EADDRINUSE/);
    await assert.rejects(fetch(`http://localhost:${port}/`));
  } finally {
    holder.close();
  }
});

test("pluginBridge loads the bridge, and ws with it, only when the dev server starts", () => {
  const url = (file: string) => JSON.stringify(pathToFileURL(new URL(file, import.meta.url).pathname).href);
  const script = `
import { registerHooks } from "node:module";
const resolved = [];
registerHooks({ resolve: (specifier, context, next) => (resolved.push(specifier), next(specifier, context)) });
const { pluginBridge } = await import(${url("../../src/rstack/index.ts")});
pluginBridge();
const withPlugin = resolved.includes("ws");
await import(${url("../../src/bridge/bridge.ts")});
console.log(JSON.stringify({ withPlugin, withBridge: resolved.includes("ws") }));
`;
  const child = spawnSync(process.execPath, ["--conditions=source", "--input-type=module", "--eval", script], { encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { withPlugin: false, withBridge: true });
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
