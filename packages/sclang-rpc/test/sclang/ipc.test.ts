// The methods of TauriIPC, and the JSON-RPC transport of every method.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DISCONNECTED, NOT_CONNECTED, TIMEOUT as CLIENT_TIMEOUT } from "../../src/client.ts";
import { handle, Session, sleep, TIMEOUT } from "./harness.ts";

const APIS = ["document.setCurrent", "lsp.available", "lsp.message", "lsp.start", "source.read"];

test("hello describes the bridge", async () => {
  await using b = await Session.start("hello_describes_the_bridge");
  const hello = await b.ok("hello");
  assert.deepEqual(hello, b.ready);
  assert.deepEqual([hello.protocol, hello.ide, hello.transport, hello.pid], [3, "tauri", "tcp", b.pid]);
  assert.ok(typeof hello.version === "string" && hello.version.length > 0);
  assert.ok(hello.langPort >= b.udpPort && hello.langPort < b.udpPort + 10, `langPort ${hello.langPort}, requested ${b.udpPort}`);
  const methods = [
    "apis", "classInfo", "classes", "eval", "hello", "history", "inspect", "methods", "perform", "pin",
    "release", "roots", "subscribe", "unpin", "unsubscribe", "watchEnvironment",
  ];
  assert.deepEqual(hello.methods, methods);
  assert.deepEqual(hello.apis, APIS);
});

test("methods and apis repeat hello", async () => {
  await using b = await Session.start("methods_and_apis_repeat_hello");
  assert.deepEqual(await b.ok("methods"), b.ready.methods);
  assert.deepEqual(await b.ok("apis"), APIS);
});

test("protocol errors and the token", async () => {
  await using b = await Session.start("protocol_errors_and_the_token");
  const parse: any = await b.raw(b.token, "{not json", TIMEOUT);
  assert.deepEqual([parse?.id, parse?.error.code], [null, -32700]);
  const invalid: any = await b.raw(b.token, '{"jsonrpc":"2.0","id":null}', TIMEOUT);
  assert.equal(invalid?.error.code, -32600);
  const missing = await b.callUnknown("nope");
  assert.deepEqual([missing.code, missing.message], [-32601, "method not found: nope"]);
  assert.equal((await b.callUnknown("api.thing")).code, -32601);

  assert.equal(await b.raw("wrong token", '{"jsonrpc":"2.0","id":null,"method":"hello"}', 1000), undefined);
  await b.ok("hello");
});

test("requests fail cleanly around disconnections", async () => {
  await using b = await Session.start("requests_fail_cleanly_around_disconnections");
  // The busy stdin command leaves the request unread in the socket, then closes the connection.
  b.stdin("var t = Main.elapsedTime; while { Main.elapsedTime - t < 1 } {}; TauriIPC.stop");
  await sleep(200);
  const lost = await b.call("hello");
  assert.equal("error" in lost && lost.error.code, DISCONNECTED);
  const refused = await b.call("hello");
  assert.equal("error" in refused && refused.error.code, NOT_CONNECTED);

  b.stdin("TauriIPC.autoStart");
  await b.notification("ready");
  const kept = handle(await b.eval("[1]"));
  b.stdin("thisProcess.recompile");
  await b.disconnected();
  await b.notification("ready", 60_000);
  await b.ok("hello");
  assert.equal((await b.err("inspect", { target: { handle: kept } })).code, -32002);
});

test("concurrent requests and timeouts", async () => {
  await using b = await Session.start("concurrent_requests_and_timeouts");
  const doubles = await Promise.all(Array.from({ length: 10 }, (_, i) => b.eval(`${i} * 2`)));
  assert.deepEqual(doubles.map((ref) => ref.value), Array.from({ length: 10 }, (_, i) => i * 2));
  const slow = { code: "var t = Main.elapsedTime; while { Main.elapsedTime - t < 2 } {}; 1" };
  const timeout = await b.call("eval", slow, { timeout: 500 });
  assert.equal("error" in timeout && timeout.error.code, CLIENT_TIMEOUT);
  assert.equal((await b.ok("hello")).protocol, 3);
});
