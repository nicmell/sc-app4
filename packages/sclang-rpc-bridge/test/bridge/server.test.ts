import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { exitCode, freePort, statusAt } from "../helpers.ts";

import type { TestContext } from "node:test";

const SERVER = fileURLToPath(
  new URL("../../src/bridge/server.ts", import.meta.url),
);

/** The bridge alone, with the flags `args`, which the end of `t` stops. */
function server(t: TestContext, args: string[]) {
  const child = spawn(
    process.execPath,
    ["--conditions=source", SERVER, ...args],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  t.after(() => {
    child.kill();
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  return child;
}

test("the bridge alone listens on --ws-port, for sclang at --sclang, and stops on SIGTERM", async (t) => {
  const wsPort = await freePort();
  const child = server(t, [
    "--sclang",
    "127.0.0.1:57999",
    "--ws-port",
    String(wsPort),
  ]);
  let output = "";
  let stderr = "";
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.includes("\n")) {
        resolve();
      }
    });
    child.once("exit", (code) => {
      reject(
        new Error(
          `the bridge alone exited with ${String(code)} before its first line: ${stderr}`,
        ),
      );
    });
  });
  assert.match(output, /127\.0\.0\.1:57999/u);
  assert.equal(await statusAt(wsPort), 426);
  child.kill("SIGTERM");
  assert.equal(await exitCode(child, "exit"), 0);
});

test("a flag that the bridge alone does not know stops it with the exit code 2", async (t) => {
  assert.equal(await exitCode(server(t, ["--port", "4000"]), "close"), 2);
});
