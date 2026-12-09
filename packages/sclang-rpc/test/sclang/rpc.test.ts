// The methods of RPC, and the JSON-RPC transport of every method.
import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { TIMEOUT as CLIENT_TIMEOUT } from "../../src/client.ts";

import { Session, TIMEOUT } from "./harness.ts";

test("hello describes the bridge", async () => {
  await using b = await Session.start("hello_describes_the_bridge");
  const hello = await b.ok("hello");
  assert.deepEqual(hello, b.info);
  assert.deepEqual(
    [hello.protocol, hello.ide, hello.transport, hello.pid, hello.langPort],
    [7, "rpc", "udp", b.pid, b.udpPort],
  );
  assert.ok(typeof hello.version === "string" && hello.version.length > 0);
});

test("a request that is not JSON, not valid or of an unknown method gets its JSON-RPC error", async () => {
  await using b = await Session.start("a_bad_request_gets_its_json_rpc_error");
  assert.partialDeepStrictEqual(await b.raw("{not json", TIMEOUT), {
    id: null,
    error: { code: -32700 },
  });
  assert.partialDeepStrictEqual(
    await b.raw('{"jsonrpc":"2.0","id":null}', TIMEOUT),
    { error: { code: -32600 } },
  );
  const missing = await b.callUnknown("nope");
  assert.equal(missing.code, -32601);
  const apiThing = await b.callUnknown("api.thing");
  assert.equal(apiThing.code, -32601);
});

test("the RPC stops, starts again, and answers after a recompile", async () => {
  await using b = await Session.start(
    "the_rpc_stops_starts_again_and_answers_after_a_recompile",
  );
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

test("concurrent requests get their own results", async () => {
  await using b = await Session.start(
    "concurrent_requests_get_their_own_results",
  );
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
});
