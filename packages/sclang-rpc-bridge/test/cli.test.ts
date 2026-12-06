import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import http, { type IncomingMessage } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { PLUGIN_CONFIG } from "../src/config.ts";
import { startDev } from "../src/dev.ts";
import { freePort, tempDir, waitFor, writeFiles } from "./helpers.ts";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/cli.ts");

/** The plugin.config.ts of a plugin whose bridge listens on `wsPort`, with its channel of the language server on `lspPort` or off, for writeFiles. */
function configFile(wsPort: number, lspPort?: number) {
  const lsp = lspPort === undefined ? "{ enabled: false }" : `{ port: ${lspPort} }`;
  return { [PLUGIN_CONFIG]: `export default { bridge: { wsPort: ${wsPort}, lsp: ${lsp} } };\n` };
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

test("sclang runs sclang -i rpc on the port of the configuration, with the port of the channel of the language server", async (t) => {
  const dir = tempDir(t, "cli-sclang");
  const fake = path.join(dir, "sclang");
  writeFileSync(fake, '#!/bin/sh\necho "$* rpc=$SCLANG_RPC_PORT lsp=${SCLANG_LSP_PORT-none}"\n', { mode: 0o755 });
  const run = async () => {
    const cli = spawn(process.execPath, ["--conditions=source", CLI, "sclang"], {
      cwd: dir,
      env: { ...process.env, SCLANG: fake, SCLANG_LSP_PORT: "1" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";
    cli.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
    const [code] = await once(cli, "close");
    assert.equal(code, 0);
    return output;
  };
  assert.match(await run(), /^-i rpc -u 57120 rpc=57120 lsp=57132$/m);
  writeFileSync(path.join(dir, PLUGIN_CONFIG), "export default { bridge: { lsp: { enabled: false } } };\n");
  assert.match(await run(), /^-i rpc -u 57120 rpc=57120 lsp=none$/m);
});

test("bridge serves the WebSocket of plugin.config.ts, with the channel of the language server, and stops on SIGTERM", async (t) => {
  const wsPort = await freePort();
  const lspPort = await freePort();
  const dir = pluginDir(t, wsPort, await freePort());
  writeFiles(dir, configFile(wsPort, lspPort));
  const cli = spawn(process.execPath, ["--conditions=source", CLI, "bridge"], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  cli.stdout.setEncoding("utf8");
  await new Promise<void>((resolve) =>
    cli.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.includes("lsp: ")) resolve();
    }),
  );
  assert.match(output, new RegExp(`ws://127\\.0\\.0\\.1:${wsPort}, for sclang at UDP 127\\.0\\.0\\.1:57120`));
  assert.ok(output.includes(`lsp: waiting for sclang on 127.0.0.1:${lspPort}, for the language server`), output);
  assert.equal(await statusAt(wsPort), 426);
  cli.kill("SIGTERM");
  const [code] = await once(cli, "exit");
  assert.equal(code, 0);
});

test("bridge on a port that another server holds exits with 1, with the message and no stack", async (t) => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const dir = pluginDir(t, (holder.address() as { port: number }).port, await freePort());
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
