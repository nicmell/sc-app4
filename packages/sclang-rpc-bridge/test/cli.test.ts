import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import http, { type IncomingMessage } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { PLUGIN_CONFIG } from "../src/config.ts";
import { startDev } from "../src/dev.ts";
import { WebSocket } from "ws";
import { fakeSclang, freePort, freeUdpPort, Inbox, tempDir, waitFor, writeFiles } from "./helpers.ts";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/cli.ts");

/** The plugin.config.ts of a plugin whose bridge listens on `port`, with its channel of the language server on `lspPort` or off, for writeFiles. */
function configFile(port: number, lspPort?: number) {
  const lsp = lspPort === undefined ? "{ enabled: false }" : `{ port: ${lspPort} }`;
  return { [PLUGIN_CONFIG]: `export default { bridge: { port: ${port}, lsp: ${lsp} } };\n` };
}

/**
 * A plugin with its dev server on `devPort` and its bridge on `port`. Its rsbuild.config.mjs restarts the server
 * when plugin.config.ts changes, as pluginSclangRpc does.
 */
function pluginDir(t: TestContext, port: number, devPort: number) {
  const dir = tempDir(t, "cli");
  const watched = JSON.stringify(path.join(dir, PLUGIN_CONFIG));
  return writeFiles(dir, {
    "src/index.js": "",
    ...configFile(port),
    "rsbuild.config.mjs": `export default { server: { port: ${devPort}, strictPort: true }, dev: { watchFiles: [{ paths: ${watched}, type: "reload-server" }] } };\n`,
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

test("dev serves the WebSocket of plugin.config.ts, with the channel of the language server, and stops on SIGTERM", async (t) => {
  const port = await freePort();
  const lspPort = await freePort();
  const dir = pluginDir(t, port, await freePort());
  writeFiles(dir, configFile(port, lspPort));
  const cli = spawn(process.execPath, ["--conditions=source", CLI, "dev"], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => cli.kill("SIGKILL"));
  let output = "";
  cli.stdout.setEncoding("utf8");
  await new Promise<void>((resolve) =>
    cli.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.includes("lsp: ")) resolve();
    }),
  );
  assert.match(output, new RegExp(`ws://127\\.0\\.0\\.1:${port}, for sclang \\S+ at UDP 127\\.0\\.0\\.1:57120`));
  assert.ok(output.includes(`lsp: waiting for sclang on 127.0.0.1:${lspPort}, for the language server`), output);
  assert.equal(await statusAt(port), 426);
  // Rsbuild handles SIGTERM itself, and exits with 143.
  cli.kill("SIGTERM");
  await once(cli, "exit");
  assert.equal(await statusAt(port), undefined);
});

test("dev with the bridge on a port that another server holds exits with 1, with the message and no stack", async (t) => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const dir = pluginDir(t, (holder.address() as { port: number }).port, await freePort());
    const cli = spawn(process.execPath, ["--conditions=source", CLI, "dev"], { cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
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
  const port = await freePort();
  const dev = await startDev(pluginDir(t, port, await freePort()), true);
  assert.equal(await statusAt(port), 426);
  await dev.close();
  assert.equal(await statusAt(port), undefined);
});

test("dev without the bridge leaves the port of the WebSocket free", async (t) => {
  const port = await freePort();
  const dev = await startDev(pluginDir(t, port, await freePort()), false);
  assert.equal(await statusAt(port), undefined);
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

test("dev writes its stdin, a pipe, to the sclang that a page started", async (t) => {
  const port = await freePort();
  const dir = pluginDir(t, port, await freePort());
  writeFiles(dir, { [PLUGIN_CONFIG]: `export default { bridge: { sclang: "127.0.0.1:${await freeUdpPort()}", port: ${port}, lsp: { enabled: false } } };\n` });
  const sclang = fakeSclang(t, 'exec cat > "$(dirname "$0")/stdin"');
  const env = { ...process.env, SCLANG: sclang };
  const cli = spawn(process.execPath, ["--conditions=source", CLI, "dev"], { cwd: dir, env, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => cli.kill("SIGKILL"));
  let output = "";
  cli.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  assert.ok(await waitFor(() => output.includes(`for sclang ${sclang} at UDP`)), output);
  const page = new WebSocket(`ws://127.0.0.1:${port}/`);
  const inbox = new Inbox(page);
  await inbox.next("/start");
  cli.stdin.write("1 + 2\f");
  const stdin = path.join(path.dirname(sclang), "stdin");
  assert.ok(await waitFor(() => existsSync(stdin) && readFileSync(stdin, "utf8") === "1 + 2\f"), "the stdin of dev did not reach sclang");
  page.close();
  cli.kill("SIGTERM");
  await once(cli, "exit");
});
