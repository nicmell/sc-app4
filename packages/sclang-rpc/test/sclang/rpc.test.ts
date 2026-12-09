// The methods of RPC, and the JSON-RPC transport of every method.
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { test } from "node:test";

import { TIMEOUT as CLIENT_TIMEOUT } from "../../src/client.ts";
import { rpcMessage } from "../../src/codec.ts";

import { Session, sleep, TIMEOUT } from "./harness.ts";

const APIS = [
  "document.setCurrent",
  "lsp.available",
  "lsp.message",
  "lsp.start",
];

test("hello describes the bridge", async () => {
  await using b = await Session.start("hello_describes_the_bridge");
  const hello = await b.ok("hello");
  assert.deepEqual(hello, b.info);
  assert.deepEqual(
    [hello.protocol, hello.ide, hello.transport, hello.pid, hello.langPort],
    [7, "rpc", "udp", b.pid, b.udpPort],
  );
  assert.ok(typeof hello.version === "string" && hello.version.length > 0);
  const methods = [
    "apis",
    "classInfo",
    "classes",
    "eval",
    "hello",
    "history",
    "inspect",
    "methods",
    "perform",
    "pin",
    "release",
    "roots",
    "subscribe",
    "unpin",
    "unsubscribe",
    "watchEnvironment",
  ];
  assert.deepEqual(hello.methods, methods);
  assert.deepEqual(hello.apis, APIS);
});

test("methods and apis repeat hello", async () => {
  await using b = await Session.start("methods_and_apis_repeat_hello");
  assert.deepEqual(await b.ok("methods"), b.info.methods);
  assert.deepEqual(await b.ok("apis"), APIS);
});

test("protocol errors", async () => {
  await using b = await Session.start("protocol_errors");
  assert.partialDeepStrictEqual(await b.raw("{not json", TIMEOUT), {
    id: null,
    error: { code: -32700 },
  });
  assert.partialDeepStrictEqual(
    await b.raw('{"jsonrpc":"2.0","id":null}', TIMEOUT),
    { error: { code: -32600 } },
  );
  const missing = await b.callUnknown("nope");
  assert.deepEqual(
    [missing.code, missing.message],
    [-32601, "method not found: nope"],
  );
  const apiThing = await b.callUnknown("api.thing");
  assert.equal(apiThing.code, -32601);
});

test("a /rpc message with a string is a response, and sclang answers nothing", async () => {
  await using b = await Session.start(
    "a_rpc_message_with_a_string_gets_no_answer",
  );
  const socket = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => {
    socket.bind(0, "127.0.0.1", resolve);
  });
  const answers: Buffer[] = [];
  socket.on("message", (datagram) => answers.push(datagram));
  try {
    socket.send(
      rpcMessage(JSON.stringify({ jsonrpc: "2.0", id: "9", method: "hello" })),
      b.udpPort,
      "127.0.0.1",
    );
    await sleep(500);
    assert.equal(answers.length, 0);
    const hello = await b.ok("hello");
    assert.equal(hello.protocol, 7);
  } finally {
    socket.close();
  }
});

test("stop, autoStart and a recompile", async () => {
  await using b = await Session.start("stop_autostart_and_a_recompile");
  let mark = b.post.length;
  b.stdin("RPC.stop");
  await b.postContaining("-> RPC", TIMEOUT, mark);
  const ignored = await b.call("hello", undefined, { timeout: 500 });
  assert.equal("error" in ignored && ignored.error.code, CLIENT_TIMEOUT);
  b.stdin("RPC.autoStart");
  await b.answered(TIMEOUT);
  mark = b.post.length;
  b.stdin("thisProcess.recompile");
  await b.postContaining("compile done", 60_000, mark);
  const info = await b.answered();
  assert.equal(info.pid, b.pid);
});

test("concurrent requests and timeouts", async () => {
  await using b = await Session.start("concurrent_requests_and_timeouts");
  const doubles = await Promise.all(
    Array.from(
      { length: 10 },
      async (_, index) => await b.eval(`${index} * 2`),
    ),
  );
  assert.deepEqual(
    doubles.map((ref) => ref.value),
    Array.from({ length: 10 }, (_, index) => index * 2),
  );
  const slow = {
    code: "var t = Main.elapsedTime; while { Main.elapsedTime - t < 2 } {}; 1",
  };
  const timeout = await b.call("eval", slow, { timeout: 500 });
  assert.equal("error" in timeout && timeout.error.code, CLIENT_TIMEOUT);
  const hello = await b.ok("hello");
  assert.equal(hello.protocol, 7);
});
