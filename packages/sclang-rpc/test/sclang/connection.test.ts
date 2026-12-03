// The connection of the quark: it waits for the bridge, and connects again after a drop.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Info } from "../../src/protocol.ts";
import { handle, Session } from "./harness.ts";

test("sclang connects to a bridge that starts after it", async () => {
  await using b = await Session.launch("sclang_connects_to_a_bridge_that_starts_after_it", { listenAfter: 2500 });
  const ready = (await b.notification("ready", 60_000)) as Info;
  assert.equal(ready.protocol, 3);
  assert.equal((await b.ok("hello")).pid, b.pid);
});

test("sclang connects again after the bridge drops the connection", async () => {
  await using b = await Session.start("sclang_connects_again_after_the_bridge_drops_the_connection");
  const kept = handle(await b.eval("[1]"));
  b.dropConnection();
  await b.disconnected();
  await b.notification("ready");
  await b.ok("hello");
  assert.equal((await b.err("inspect", { target: { handle: kept } })).code, -32002);
});

test("stop ends the connection and the attempts", async () => {
  await using b = await Session.start("stop_ends_the_connection_and_the_attempts");
  b.stdin("TauriIPC.stop");
  await b.disconnected();
  await b.noNotification("ready", 2500);
});
