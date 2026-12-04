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
import { readSettings, startDev } from "../src/rsbuild.ts";
import { DEFAULT_SETTINGS, SETTINGS } from "../src/settings.ts";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/cli.ts");

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const emptyDir = () => mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-cli-"));

/** A plugin whose rsbuild.config.mjs exposes `settings` as pluginSclangRpc does, with its dev server on `port`. */
function pluginDir(settings: object, port: number) {
  const dir = emptyDir();
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src/index.js"), "");
  writeFileSync(
    path.join(dir, "rsbuild.config.mjs"),
    `export default {
  server: { port: ${port}, strictPort: true },
  plugins: [{ name: "settings", setup(api) { api.expose(${JSON.stringify(SETTINGS)}, ${JSON.stringify(settings)}); } }],
};
`,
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

test("without rsbuild.config, the settings are the defaults", async () => {
  assert.deepEqual(await readSettings(emptyDir()), DEFAULT_SETTINGS);
});

test("bridge serves the WebSocket that the plugin exposes, and stops on SIGTERM", async () => {
  const wsPort = await freePort();
  const dir = pluginDir({ wsPort }, await freePort());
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

test("dev runs the bridge while its dev server runs", async () => {
  const wsPort = await freePort();
  const dev = await startDev(pluginDir({ wsPort }, await freePort()), true);
  assert.equal(await statusAt(wsPort), 426);
  await dev.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("dev without the bridge leaves the port of the WebSocket free", async () => {
  const wsPort = await freePort();
  const dev = await startDev(pluginDir({ wsPort }, await freePort()), false);
  assert.equal(await statusAt(wsPort), undefined);
  await dev.close();
});
