import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage } from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startDev } from "../src/dev.ts";
import { PLUGIN_CONFIG } from "../src/settings.ts";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/cli.ts");

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Writes the plugin.config.ts of `dir`, with `wsPort` in its bridge. */
function writePluginConfig(dir: string, wsPort: number) {
  writeFileSync(path.join(dir, PLUGIN_CONFIG), `export default { bridge: { wsPort: ${wsPort} } };\n`);
}

/**
 * A plugin with its dev server on `port` and its bridge on `wsPort`. Its rsbuild.config.mjs restarts the server
 * when plugin.config.ts changes, as pluginSclangRpc does.
 */
function pluginDir(wsPort: number, port: number) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-cli-"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src/index.js"), "");
  writePluginConfig(dir, wsPort);
  const watched = JSON.stringify(path.join(dir, PLUGIN_CONFIG));
  writeFileSync(
    path.join(dir, "rsbuild.config.mjs"),
    `export default { server: { port: ${port}, strictPort: true }, dev: { watchFiles: [{ paths: ${watched}, type: "reload-server" }] } };\n`,
  );
  return dir;
}

/** The status of an HTTP request to `port`: 426 while a bridge listens there, undefined when nothing does. */
async function statusAt(port: number): Promise<number | undefined> {
  try {
    const [response] = (await once(http.get(`http://127.0.0.1:${port}/`), "response")) as [IncomingMessage];
    response.resume();
    return response.statusCode;
  } catch {
    return undefined;
  }
}

/** Waits until `check` holds, for at most `timeout` ms. */
async function waitFor(check: () => Promise<boolean>, timeout = 10000): Promise<boolean> {
  for (const start = Date.now(); Date.now() - start < timeout; await sleep(100)) {
    if (await check()) return true;
  }
  return false;
}

test("bridge serves the WebSocket of plugin.config.ts, and stops on SIGTERM", async () => {
  const wsPort = await freePort();
  const dir = pluginDir(wsPort, await freePort());
  const cli = spawn(process.execPath, ["--conditions=source", CLI, "bridge"], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  cli.stdout.setEncoding("utf8");
  await new Promise<void>((resolve) =>
    cli.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.includes("waiting for a client")) resolve();
    }),
  );
  assert.match(output, new RegExp(`ws://127\\.0\\.0\\.1:${wsPort}, for sclang at UDP 127\\.0\\.0\\.1:57120`));
  assert.equal(await statusAt(wsPort), 426);
  cli.kill("SIGTERM");
  const [code] = await once(cli, "exit");
  assert.equal(code, 0);
});

test("bridge on a port that another server holds exits with 1, with the message and no stack", async () => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const dir = pluginDir((holder.address() as { port: number }).port, await freePort());
    const cli = spawn(process.execPath, ["--conditions=source", CLI, "bridge"], { cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    cli.stderr.setEncoding("utf8");
    cli.stderr.on("data", (chunk: string) => (stderr += chunk));
    const [code] = await once(cli, "close");
    assert.equal(code, 1);
    assert.match(stderr, /EADDRINUSE/);
    assert.doesNotMatch(stderr, /^\s+at /m);
  } finally {
    holder.close();
  }
});

test("dev runs the bridge while its dev server runs", async () => {
  const wsPort = await freePort();
  const dev = await startDev(pluginDir(wsPort, await freePort()), true);
  assert.equal(await statusAt(wsPort), 426);
  await dev.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("dev without the bridge leaves the port of the WebSocket free", async () => {
  const wsPort = await freePort();
  const dev = await startDev(pluginDir(wsPort, await freePort()), false);
  assert.equal(await statusAt(wsPort), undefined);
  await dev.close();
});

test("a change of plugin.config.ts restarts the dev server, and the bridge on its new port", async () => {
  const [before, after] = [await freePort(), await freePort()];
  const dir = pluginDir(before, await freePort());
  const dev = await startDev(dir, true);
  assert.equal(await statusAt(before), 426);
  writePluginConfig(dir, after);
  assert.ok(await waitFor(async () => (await statusAt(after)) === 426), "the bridge did not move to the new port");
  assert.equal(await statusAt(before), undefined);
  await dev.close();
  assert.equal(await statusAt(after), undefined);
});
