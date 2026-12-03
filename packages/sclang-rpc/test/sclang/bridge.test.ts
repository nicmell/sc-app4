// The Node bridge between a WebSocket client and the real sclang.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { startBridge } from "../../bridge/bridge.ts";
import { SclangClient } from "../../src/client.ts";
import { websocketTransport } from "../../src/transport.ts";
import { spawnSclang, stopSclang } from "./harness.ts";

test("a WebSocket client reaches sclang through the Node bridge", { timeout: 60_000 }, async () => {
  const token = randomBytes(16).toString("hex");
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port: 0 }, wsPort: 0, token });
  const connected = new Promise((resolve) => bridge.onEvent((event) => event.kind === "sclang-connected" && resolve(event)));
  const sclang = spawnSclang(bridge.sclangPort, token);
  try {
    await connected;
    const client = new SclangClient(await websocketTransport(`ws://127.0.0.1:${bridge.wsPort}/?token=${token}`), { token });
    assert.equal((await client.request("hello")).protocol, 3);
    assert.equal((await client.request("eval", { code: "1 + 2" })).ref.value, 3);
    client.close();
  } finally {
    await stopSclang(sclang);
    await bridge.close();
  }
});
