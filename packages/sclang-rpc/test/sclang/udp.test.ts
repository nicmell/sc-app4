// The UDP transport of the quark: it answers at the address of each request, without a connection.
import assert from "node:assert/strict";
import { test } from "node:test";

import { NOT_CONNECTED, SclangClient } from "../../src/client.ts";
import { connectUdp, udpTransport } from "../../src/node.ts";

import { handle, Session, sleep, TIMEOUT } from "./harness.ts";

async function otherClient(b: Session): Promise<SclangClient> {
  return new SclangClient(
    udpTransport(await connectUdp("127.0.0.1", b.udpPort)),
  );
}

test("a request fails at once when sclang is not running", async () => {
  await using b = await Session.start(
    "a_request_fails_at_once_when_sclang_is_not_running",
  );
  b.stdin("0.exit");
  await b.exited();
  const started = Date.now();
  const failed = await b.call("hello");
  assert.equal("error" in failed && failed.error.code, NOT_CONNECTED);
  assert.ok(
    Date.now() - started < 1000,
    `the request failed after ${Date.now() - started} ms`,
  );
});

test("sclang answers at the address of each request", async () => {
  await using b = await Session.start(
    "sclang_answers_at_the_address_of_each_request",
  );
  const other = await otherClient(b);
  try {
    const [mine, theirs] = await Promise.all([
      b.eval("1 + 1"),
      other.request("eval", { code: "2 + 2" }),
    ]);
    assert.deepEqual([mine.value, theirs.ref.value], [2, 4]);
  } finally {
    other.close();
  }
});

test("notifications go to the address of the last request", async () => {
  await using b = await Session.start(
    "notifications_go_to_the_address_of_the_last_request",
  );
  const other = await otherClient(b);
  try {
    const seen: string[] = [];
    other.on("evalResult", (params) => seen.push(params.code));
    await other.request("hello");
    b.stdin("1 + 1");
    const deadline = Date.now() + TIMEOUT;
    while (seen.length === 0 && Date.now() < deadline) {
      await sleep(20);
    }
    assert.deepEqual(seen, ["1 + 1"]);
    await b.noNotification("evalResult", 300);

    await b.ok("hello");
    b.stdin("2 + 2");
    assert.equal(
      ((await b.notification("evalResult")) as { code: string }).code,
      "2 + 2",
    );
    assert.deepEqual(seen, ["1 + 1"]);
  } finally {
    other.close();
  }
});

test("hello releases the handles", async () => {
  await using b = await Session.start("hello_releases_the_handles");
  const kept = handle(await b.eval("[1]"));
  await b.ok("inspect", { target: { handle: kept } });
  await b.ok("hello");
  assert.equal(
    (await b.err("inspect", { target: { handle: kept } })).code,
    -32002,
  );
});

test("the quark reports a port other than SCLANG_RPC_PORT", async () => {
  await using b = await Session.start(
    "the_quark_reports_a_port_other_than_sclang_rpc_port",
    { env: { SCLANG_RPC_PORT: "1" } },
  );
  await b.postContaining(`RPC: sclang listens on UDP port ${b.udpPort}, not 1`);
});
