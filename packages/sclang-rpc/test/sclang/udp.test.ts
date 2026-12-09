// The UDP transport of the quark: it answers at the address of each request, without a connection.
import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { SclangClient } from "../../src/client.ts";
import { connectUdp, udpTransport } from "../../src/node.ts";

import { handle, Session, sleep, TIMEOUT } from "./harness.ts";

async function otherClient(b: Session): Promise<SclangClient> {
  return new SclangClient(
    udpTransport(await connectUdp("127.0.0.1", b.udpPort)),
  );
}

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
    await b.errorCode("inspect", { target: { handle: kept } }),
    -32002,
  );
});
