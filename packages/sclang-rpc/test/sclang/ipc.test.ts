// The methods of TauriIPC, and the JSON-RPC transport of every method.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TIMEOUT as CLIENT_TIMEOUT } from "../../src/client.ts";
import { Session, TIMEOUT } from "./harness.ts";

const APIS = ["document.setCurrent", "lsp.available", "lsp.message", "lsp.start", "source.read"];

test("hello describes the bridge", async () => {
  await using b = await Session.start("hello_describes_the_bridge");
  const hello = await b.ok("hello");
  assert.deepEqual(hello, b.info);
  assert.deepEqual([hello.protocol, hello.ide, hello.transport, hello.pid, hello.langPort], [4, "tauri", "udp", b.pid, b.udpPort]);
  assert.ok(typeof hello.version === "string" && hello.version.length > 0);
  const methods = [
    "apis", "classInfo", "classes", "eval", "hello", "history", "inspect", "methods", "perform", "pin",
    "release", "roots", "subscribe", "unpin", "unsubscribe", "watchEnvironment",
  ];
  assert.deepEqual(hello.methods, methods);
  assert.deepEqual(hello.apis, APIS);
});

test("methods and apis repeat hello", async () => {
  await using b = await Session.start("methods_and_apis_repeat_hello");
  assert.deepEqual(await b.ok("methods"), b.info.methods);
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

test("stop, autoStart and a recompile", async () => {
  await using b = await Session.start("stop_autostart_and_a_recompile");
  let mark = b.post.length;
  b.stdin("TauriIPC.stop");
  await b.postContaining("-> TauriIPC", TIMEOUT, mark);
  const ignored = await b.call("hello", undefined, { timeout: 500 });
  assert.equal("error" in ignored && ignored.error.code, CLIENT_TIMEOUT);
  b.stdin("TauriIPC.autoStart");
  await b.answered(TIMEOUT);
  mark = b.post.length;
  b.stdin("thisProcess.recompile");
  await b.postContaining("compile done", 60_000, mark);
  assert.equal((await b.answered()).pid, b.pid);
});

test("concurrent requests and timeouts", async () => {
  await using b = await Session.start("concurrent_requests_and_timeouts");
  const doubles = await Promise.all(Array.from({ length: 10 }, (_, i) => b.eval(`${i} * 2`)));
  assert.deepEqual(doubles.map((ref) => ref.value), Array.from({ length: 10 }, (_, i) => i * 2));
  const slow = { code: "var t = Main.elapsedTime; while { Main.elapsedTime - t < 2 } {}; 1" };
  const timeout = await b.call("eval", slow, { timeout: 500 });
  assert.equal("error" in timeout && timeout.error.code, CLIENT_TIMEOUT);
  assert.equal((await b.ok("hello")).protocol, 4);
});
