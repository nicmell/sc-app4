import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { listeningPort } from "../../src/bridge/bridge.ts";
import { exitCode, freePort, statusAt } from "../helpers.ts";

const SERVER = fileURLToPath(
  new URL("../../src/bridge/server.ts", import.meta.url),
);

/** The bridge alone, with the flags `args`. */
function server(args: string[]) {
  const child = spawn(
    process.execPath,
    ["--conditions=source", SERVER, ...args],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  return child;
}

/** The exit code and the stderr of a bridge alone that stops on its own. */
async function failure(
  args: string[],
): Promise<{ code: number; stderr: string }> {
  const child = server(args);
  let stderr = "";
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const code = await exitCode(child, "close");
  return { code: code ?? -1, stderr };
}

test("the bridge alone listens on --ws-port, for sclang at --sclang, and stops on SIGTERM", async () => {
  const wsPort = await freePort();
  const child = server([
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
  assert.equal(
    output,
    `bridge: waiting for a client on ws://127.0.0.1:${wsPort}, for sclang at UDP 127.0.0.1:57999\n`,
  );
  assert.equal(await statusAt(wsPort), 426);
  child.kill("SIGTERM");
  assert.equal(await exitCode(child, "exit"), 0);
});

test("the bridge alone on a port that another server holds exits with 1, with the message and no stack", async () => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const { code, stderr } = await failure([
      "--ws-port",
      String(listeningPort(holder)),
    ]);
    assert.equal(code, 1);
    assert.match(stderr, /EADDRINUSE/u);
    assert.doesNotMatch(stderr, /^\s+at /mu);
  } finally {
    holder.close();
  }
});

test("a flag that the bridge alone does not know, or a value that is not valid, gives the usage and exits with 2", async () => {
  const cases: [string[], RegExp][] = [
    [["--port", "4000"], /Unknown option '--port'/u],
    [["--ws-port", "abc"], /--ws-port must be a port number, not "abc"/u],
    [["--ws-port", "70000"], /wsPort must be a port number, not 70000/u],
    [["--sclang", "nowhere"], /sclang must be "host:port", not "nowhere"/u],
  ];
  for (const [args, problem] of cases) {
    const { code, stderr } = await failure(args);
    assert.equal(code, 2, args.join(" "));
    assert.match(stderr, problem);
    assert.match(stderr, /^usage: /mu);
  }
});
