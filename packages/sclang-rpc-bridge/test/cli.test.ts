import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage } from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/cli.ts");

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("bridge reads the configuration of the folder, serves its WebSocket, and stops on SIGTERM", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-cli-"));
  const wsPort = await freePort();
  writeFileSync(path.join(dir, "sclang-rpc-bridge.json"), JSON.stringify({ wsPort }));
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
  const [response] = (await once(http.get(`http://127.0.0.1:${wsPort}/`), "response")) as [IncomingMessage];
  assert.equal(response.statusCode, 426);
  cli.kill("SIGTERM");
  const [code] = await once(cli, "exit");
  assert.equal(code, 0);
});
