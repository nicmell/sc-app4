import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRsbuild } from "@rsbuild/core";
import { createRslib } from "@rslib/core";

import { listeningPort } from "../../src/bridge/bridge.ts";
import { DEFAULT_SETTINGS } from "../../src/bridge/settings.ts";
import { pluginBridge } from "../../src/rstack/bridge.ts";
import { freePort, statusAt, temporaryFolder, writeFiles } from "../helpers.ts";

import type { RsbuildConfig, RsbuildPlugin } from "@rsbuild/core";
import type { TestContext } from "node:test";

/** The URL of `file`, relative to this test, as the literal of an import. */
const source = (file: string) =>
  JSON.stringify(new URL(file, import.meta.url).href);

/** The JSON that `script`, an ES module that a child Node runs in the folder of the package, prints last. */
function runScript(script: string): unknown {
  const cwd = fileURLToPath(new URL("../..", import.meta.url));
  const child = spawnSync(
    process.execPath,
    ["--conditions=source", "--input-type=module", "--eval", script],
    { cwd, encoding: "utf8" },
  );
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout.trim().split("\n").at(-1) ?? "");
}

/** The folder of a page, with its entry. */
function pageRoot(t: TestContext) {
  return writeFiles(temporaryFolder(t, "rstack-bridge"), {
    "src/index.js": "",
  });
}

/** The Rsbuild of the page in `root` with `plugin`, whose dev server takes a free port, with `more` over its configuration. */
async function pageRsbuild(
  root: string,
  plugin: RsbuildPlugin,
  more: RsbuildConfig = {},
) {
  return await createRsbuild({
    cwd: root,
    config: {
      plugins: [plugin],
      server: { port: await freePort(), strictPort: true },
      logLevel: "warn",
      ...more,
    },
  });
}

test("the page gets SCLANG_RPC_URL, the URL of the bridge at wsPort, or at the default port", async (t) => {
  const root = pageRoot(t);
  const url = async (plugin: RsbuildPlugin) => {
    const rsbuild = await pageRsbuild(root, plugin);
    await rsbuild.initConfigs();
    return rsbuild.getNormalizedConfig().source.define["SCLANG_RPC_URL"];
  };
  assert.equal(
    await url(pluginBridge({ wsPort: 4000 })),
    JSON.stringify("ws://127.0.0.1:4000"),
  );
  assert.equal(
    await url(pluginBridge()),
    JSON.stringify(`ws://127.0.0.1:${DEFAULT_SETTINGS.wsPort}`),
  );
});

test("the bridge listens while the dev server runs, and its port is free after the close", async (t) => {
  const wsPort = await freePort();
  const rsbuild = await pageRsbuild(
    pageRoot(t),
    pluginBridge({ sclang: "127.0.0.1:57999", wsPort }),
  );
  const { server } = await rsbuild.startDevServer();
  assert.equal(await statusAt(wsPort), 426);
  await server.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("after the close, a new dev server with a new plugin takes the port of the bridge again, as in a restart", async (t) => {
  const root = pageRoot(t);
  const wsPort = await freePort();
  for (let run = 0; run < 2; run++) {
    const rsbuild = await pageRsbuild(root, pluginBridge({ wsPort }));
    const { server } = await rsbuild.startDevServer();
    assert.equal(await statusAt(wsPort), 426, `run ${run}`);
    await server.close();
  }
});

test("a dev server that fails before it listens starts no bridge, so that its next start finds the port free", async (t) => {
  const wsPort = await freePort();
  const config = {
    html: { template: "./missing.html" },
    server: { port: await freePort(), strictPort: true },
    logLevel: "silent",
  };
  // In a child process, because a bridge that the failure left open would keep this process alive.
  const result = runScript(`
import { createRsbuild } from "@rsbuild/core";
import { pluginBridge } from ${source("../../src/rstack/bridge.ts")};
const config = { ...${JSON.stringify(config)}, plugins: [pluginBridge({ wsPort: ${wsPort} })] };
const rsbuild = await createRsbuild({ cwd: ${JSON.stringify(pageRoot(t))}, config });
const failed = await rsbuild.startDevServer().then(() => false, () => true);
const bridge = await fetch("http://127.0.0.1:${wsPort}/").then(() => true, () => false);
console.log(JSON.stringify({ failed, bridge }));
process.exit(0);
`);
  assert.deepEqual(result, { failed: true, bridge: false });
});

test("a port of the bridge in use stops the start of the dev server, which closes", async (t) => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const port = await freePort();
    const plugin = pluginBridge({
      wsPort: listeningPort(holder),
    });
    const rsbuild = await pageRsbuild(pageRoot(t), plugin, {
      server: { port, strictPort: true },
      logLevel: "silent",
    });
    await assert.rejects(rsbuild.startDevServer(), /EADDRINUSE/u);
    await assert.rejects(fetch(`http://localhost:${port}/`));
  } finally {
    holder.close();
  }
});

test("pluginBridge loads the bridge, and ws with it, only when the dev server starts", () => {
  const result = runScript(`
import { registerHooks } from "node:module";
const resolved = [];
registerHooks({ resolve: (specifier, context, next) => (resolved.push(specifier), next(specifier, context)) });
const { pluginBridge } = await import(${source("../../src/rstack/index.ts")});
pluginBridge();
const withPlugin = resolved.includes("ws");
await import(${source("../../src/bridge/bridge.ts")});
console.log(JSON.stringify({ withPlugin, withBridge: resolved.includes("ws") }));
`);
  assert.deepEqual(result, { withPlugin: false, withBridge: true });
});

test("a build starts no bridge", async (t) => {
  const wsPort = await freePort();
  const rsbuild = await pageRsbuild(pageRoot(t), pluginBridge({ wsPort }));
  const build = await rsbuild.build();
  await build.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("an option that is not valid throws, with the name of the plugin", () => {
  assert.throws(() => pluginBridge({ wsPort: 0 }), {
    message: "pluginBridge: wsPort must be a port number, not 0",
  });
  assert.throws(() => pluginBridge({ sclang: "nowhere" }), {
    message: 'pluginBridge: sclang must be "host:port", not "nowhere"',
  });
});

test("in Rslib, pluginBridge throws: it goes in define.app()", async (t) => {
  const root = pageRoot(t);
  await assert.rejects(async () => {
    const rslib = await createRslib({
      cwd: root,
      config: { plugins: [pluginBridge()], logLevel: "warn" },
    });
    await rslib.build();
  }, /pluginBridge serves the page alone: it goes in define\.app\(\), not in define\.lib\(\)/u);
});
