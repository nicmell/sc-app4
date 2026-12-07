// The binding of the bridge of crates/bridge, through its addon. The tests of the crate own the contract of the bridge.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";
import http, { type IncomingMessage } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { WebSocket } from "ws";
import { startBridge, type Bridge, type BridgeEvent } from "../src/bridge.ts";
import { fakeSclang as sclangScript, freeUdpPort, Inbox, NOWHERE, sleep, tempDir, waitFor, writeFiles } from "./helpers.ts";

/** A fake sclang: a UDP socket that can send datagrams of 64 KB. */
async function fakeSclang(): Promise<dgram.Socket> {
  const socket = dgram.createSocket({ type: "udp4", sendBufferSize: 65_536 });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return socket;
}

/**
 * A bridge on a free port, for sclang at the UDP port `sclangPort`, which the end of `t` closes. A client starts a sclang
 * whose path leads nowhere.
 */
async function started(t: TestContext, sclangPort: number): Promise<Bridge> {
  return closedAfter(t, await startBridge({ sclang: { host: "127.0.0.1", port: sclangPort }, sclangPath: NOWHERE, echo: false, port: 0 }));
}

/** `bridge`, which the end of `t` closes: a failed test then leaves no bridge that keeps the process alive. */
function closedAfter(t: TestContext, bridge: Bridge): Bridge {
  t.after(() => bridge.close());
  return bridge;
}

function nextEvent(bridge: Bridge, kind: BridgeEvent["kind"]): Promise<BridgeEvent> {
  return new Promise((resolve) => {
    const remove = bridge.onEvent((event) => {
      if (event.kind !== kind) return;
      remove();
      resolve(event);
    });
  });
}

/** A client that the bridge accepted. */
async function accepted(bridge: Bridge): Promise<WebSocket> {
  const connected = nextEvent(bridge, "client-connected");
  const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/`);
  await once(ws, "open");
  await connected;
  return ws;
}

test("the bridge passes datagrams both ways", async (t) => {
  const sclang = await fakeSclang();
  const bridge = await started(t, sclang.address().port);
  const ws = await accepted(bridge);
  const inbox = new Inbox(ws);
  ws.send(Buffer.from("to sclang"));
  const [request, from] = (await once(sclang, "message")) as [Buffer, dgram.RemoteInfo];
  assert.equal(request.toString(), "to sclang");
  sclang.send("from sclang\n", from.port, from.address);
  const [blob] = await inbox.next("/rpc");
  assert.equal(Buffer.from(blob as Uint8Array).toString(), "from sclang\n");
  ws.close();
  sclang.close();
  await bridge.close();
});

test("a port where nothing listens gives the event unreachable, with its text", async (t) => {
  const closed = await fakeSclang();
  const { port } = closed.address();
  await new Promise<void>((resolve) => closed.close(resolve));
  const bridge = await started(t, port);
  const ws = await accepted(bridge);
  const unreachable = nextEvent(bridge, "unreachable");
  ws.send(Buffer.from("to nobody"));
  assert.equal((await unreachable).text, `no sclang listens at 127.0.0.1:${port}`);
  ws.close();
  await bridge.close();
});

test("a host of sclang without an IPv4 address stops the start", async () => {
  await assert.rejects(startBridge({ sclang: { host: "::1", port: 57_120 }, sclangPath: NOWHERE, port: 0 }), {
    message: "[::1]:57120 has no IPv4 address",
  });
});

test("a busy port of the WebSocket stops the start, with EADDRINUSE", async (t) => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  t.after(() => holder.close());
  const { port } = holder.address() as AddressInfo;
  await assert.rejects(startBridge({ sclang: { host: "127.0.0.1", port: 57_999 }, sclangPath: NOWHERE, port }), /^Error: listen EADDRINUSE: /);
});

test("close frees both ports, and a new bridge starts on them at once", async (t) => {
  const options = { sclang: { host: "127.0.0.1", port: 57_999 }, sclangPath: NOWHERE };
  const first = closedAfter(t, await startBridge({ ...options, port: 0, lsp: { port: 0 } }));
  const { port, lspPort } = first;
  await first.close();
  const second = closedAfter(t, await startBridge({ ...options, port, lsp: { port: lspPort! } }));
  assert.deepEqual([second.port, second.lspPort], [port, lspPort]);
  await second.close();
});

test("two calls of close share one stop, after which the port is free", async (t) => {
  const options = { sclang: { host: "127.0.0.1", port: 57_999 }, sclangPath: NOWHERE };
  const bridge = closedAfter(t, await startBridge({ ...options, port: 0 }));
  const [first, second] = [bridge.close(), bridge.close()];
  assert.equal(first, second);
  await second;
  const again = closedAfter(t, await startBridge({ ...options, port: bridge.port }));
  await again.close();
});

test("a process that only runs a bridge lives until close, then exits", async (t) => {
  const bridge = pathToFileURL(path.join(import.meta.dirname, "../src/bridge.ts")).href;
  // Nothing but the bridge holds the event loop of this script: a listener of a signal does not.
  const script = [
    `const { startBridge } = await import(${JSON.stringify(bridge)});`,
    `const bridge = await startBridge({ sclang: { host: "127.0.0.1", port: 57999 }, sclangPath: "${NOWHERE}", port: 0 });`,
    `process.once("SIGUSR2", () => void bridge.close());`,
    `console.log("started");`,
  ].join("\n");
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  const exited = once(child, "exit");
  const output = once(child.stdout, "data") as Promise<[Buffer]>;
  const [chunk] = await Promise.race([output, exited.then(([code]) => assert.fail(`the process exited with ${code} before it started the bridge`))]);
  assert.equal(chunk.toString(), "started\n");
  await sleep(500);
  assert.equal(child.exitCode, null, "the process exited while the bridge ran");
  child.kill("SIGUSR2");
  assert.deepEqual(await exited, [0, null]);
});

/** A page in a temporary folder, with index.html and static/app.js. */
function page(t: TestContext): string {
  const dir = writeFiles(tempDir(t, "files"), {
    "page/index.html": "<p>the page</p>",
    "page/static/app.js": "export {};\n",
  });
  return path.join(dir, "page");
}

/** The answer to a GET of `pathname` on `port`. Fails after 2 s without an answer. */
async function get(port: number, pathname: string) {
  const request = http.get({ host: "127.0.0.1", port, path: pathname, timeout: 2000 });
  request.on("timeout", () => request.destroy(new Error(`no answer to ${pathname} in 2 s`)));
  const [response] = (await once(request, "response")) as [IncomingMessage];
  let body = "";
  response.setEncoding("utf8");
  for await (const chunk of response) body += chunk;
  return { status: response.statusCode, type: response.headers["content-type"], body };
}

test("with files, the bridge serves them: / gives index.html, and a file comes with its type", async (t) => {
  const bridge = closedAfter(t, await startBridge({ sclang: { host: "127.0.0.1", port: 57_999 }, sclangPath: NOWHERE, port: 0, files: page(t) }));
  const index = await get(bridge.port, "/");
  assert.deepEqual([index.status, index.type, index.body], [200, "text/html", "<p>the page</p>"]);
  const script = await get(bridge.port, "/static/app.js");
  assert.deepEqual([script.status, script.type, script.body], [200, "text/javascript", "export {};\n"]);
  await bridge.close();
});

test("a client starts sclang and gets its pid, writeStdin reaches sclang, and close stops it", async (t) => {
  const sclang = sclangScript(t, 'exec cat > "$(dirname "$0")/stdin"');
  const bridge = closedAfter(t, await startBridge({ sclang: { host: "127.0.0.1", port: await freeUdpPort() }, sclangPath: sclang, echo: false, port: 0 }));
  const events: BridgeEvent[] = [];
  bridge.onEvent((event) => events.push(event));
  const ws = await accepted(bridge);
  const inbox = new Inbox(ws);
  const [pid] = await inbox.next("/start");
  assert.ok(events.some((event) => event.kind === "sclang-started" && event.text === `sclang started, pid ${pid}`), JSON.stringify(events));
  bridge.writeStdin(new TextEncoder().encode("1 + 2\f"));
  const stdin = path.join(path.dirname(sclang), "stdin");
  assert.ok(await waitFor(() => existsSync(stdin) && readFileSync(stdin, "utf8") === "1 + 2\f"), "stdin did not reach sclang");
  await bridge.close();
  assert.throws(() => process.kill(pid as number, 0), { code: "ESRCH" });
  assert.ok(events.some((event) => event.text === "sclang stopped: exited with code 0"), JSON.stringify(events));
});
