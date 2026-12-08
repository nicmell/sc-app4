// The API registry from the side of a plugin: methods added at runtime, reset functions, and OSC messages to the client.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Session, TIMEOUT } from "./harness.ts";

test("a method that API.add adds at runtime answers call", async () => {
  await using b = await Session.start("a_method_added_at_runtime_answers_call");
  await b.eval(`API.add(\\test, \\echo, { |reply, params| reply.value((got: params["value"])) }); nil`);
  assert.deepEqual(await b.client.call("test.echo", { value: "x" }), { got: "x" });
  assert.ok((await b.ok("apis")).includes("test.echo"));
});

test("hello runs the reset function of each namespace, and a new one replaces the old", async () => {
  await using b = await Session.start("hello_runs_the_reset_function_of_each_namespace");
  await b.eval(
    "~resets = []; API.addReset(\\one, { ~resets = ~resets.add(\\first) }); API.addReset(\\one, { ~resets = ~resets.add(\\one) });" +
      " API.addReset(\\two, { ~resets = ~resets.add(\\two) }); nil",
  );
  await b.ok("hello");
  assert.equal((await b.eval('~resets.collect(_.asString).sort.join(" ")')).value, "one two");
  await b.eval("~resets = []; API.reset(\\two); nil");
  assert.equal((await b.eval('~resets.collect(_.asString).join(" ")')).value, "two");
});

test("an error of a reset function goes to the post window, and hello still answers", async () => {
  await using b = await Session.start("an_error_of_a_reset_function_goes_to_the_post_window");
  await b.eval("~after = false; API.addReset(\\broken, { nil.foo }); API.addReset(\\after, { ~after = true }); nil");
  const mark = b.post.length;
  assert.equal((await b.ok("hello")).protocol, 7);
  await b.postContaining("Message 'foo' not understood", TIMEOUT, mark);
  assert.equal((await b.eval("~after")).value, true);
});

test("RPC.sendMsg sends an OSC message to the last client", async () => {
  await using b = await Session.start("rpc_sendmsg_sends_an_osc_message_to_the_last_client");
  const got = new Promise((resolve) => b.client.onOsc("/test/osc", resolve));
  await b.eval('RPC.sendMsg(\'/test/osc\', 7, 0.5, "text"); nil');
  assert.deepEqual(await got, [7, 0.5, "text"]);
});
