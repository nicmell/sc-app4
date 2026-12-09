// The API registry from the side of a plugin: methods added at runtime, and OSC messages to the client.
import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { Session } from "./harness.ts";

test("a method that API.add adds at runtime answers call", async () => {
  await using b = await Session.start("a_method_added_at_runtime_answers_call");
  await b.eval(
    `API.add(\\test, \\echo, { |reply, params| reply.value((got: params["value"])) }); nil`,
  );
  assert.deepEqual(await b.client.call("test.echo", { value: "x" }), {
    got: "x",
  });
  const apis = await b.ok("apis");
  assert.ok(apis.includes("test.echo"));
});

test("RPC.sendMsg sends an OSC message to the last client", async () => {
  await using b = await Session.start(
    "rpc_sendmsg_sends_an_osc_message_to_the_last_client",
  );
  const got = new Promise((resolve) => {
    b.client.onOsc("/test/osc", resolve);
  });
  await b.eval("RPC.sendMsg('/test/osc', 7, 0.5, \"text\"); nil");
  assert.deepEqual(await got, [7, 0.5, "text"]);
});
