import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import { createRsbuild } from "@rsbuild/core";
import { onTestFinished, test } from "@rstest/core";

import { listeningPort } from "../../src/bridge/bridge.ts";
import { pluginBridge } from "../../src/rstack/bridge.ts";
import { freePort, statusAt, temporaryFolder, writeFiles } from "../helpers.ts";

import type { RsbuildConfig, RsbuildPlugin } from "@rsbuild/core";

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
function pageRoot() {
  return writeFiles(temporaryFolder("rstack-bridge"), {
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

test("the page gets SCLANG_RPC_URL, the URL of the bridge at wsPort", async () => {
  const rsbuild = await pageRsbuild(pageRoot(), pluginBridge({ wsPort: 4000 }));
  await rsbuild.initConfigs();
  assert.equal(
    rsbuild.getNormalizedConfig().source.define["SCLANG_RPC_URL"],
    JSON.stringify("ws://127.0.0.1:4000"),
  );
});

test("the bridge listens while the dev server runs, and its port is free after the close", async () => {
  const wsPort = await freePort();
  const rsbuild = await pageRsbuild(
    pageRoot(),
    pluginBridge({ sclang: "127.0.0.1:57999", wsPort }),
  );
  const { server } = await rsbuild.startDevServer();
  onTestFinished(async () => {
    await server.close();
  });
  assert.equal(await statusAt(wsPort), 426);
  await server.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("a dev server that fails before it listens starts no bridge, so that its next start finds the port free", async () => {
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
const rsbuild = await createRsbuild({ cwd: ${JSON.stringify(pageRoot())}, config });
const failed = await rsbuild.startDevServer().then(() => false, () => true);
const bridge = await fetch("http://127.0.0.1:${wsPort}/").then(() => true, () => false);
console.log(JSON.stringify({ failed, bridge }));
process.exit(0);
`);
  assert.deepEqual(result, { failed: true, bridge: false });
});

test("a port of the bridge in use stops the start of the dev server, which closes", async () => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const port = await freePort();
    const plugin = pluginBridge({
      wsPort: listeningPort(holder),
    });
    const rsbuild = await pageRsbuild(pageRoot(), plugin, {
      server: { port, strictPort: true },
      logLevel: "silent",
    });
    await assert.rejects(rsbuild.startDevServer(), /EADDRINUSE/u);
    await assert.rejects(fetch(`http://localhost:${port}/`));
  } finally {
    holder.close();
  }
});

test("a build starts no bridge", async () => {
  const wsPort = await freePort();
  const rsbuild = await pageRsbuild(pageRoot(), pluginBridge({ wsPort }));
  const build = await rsbuild.build();
  await build.close();
  assert.equal(await statusAt(wsPort), undefined);
});
