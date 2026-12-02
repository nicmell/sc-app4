import assert from "node:assert/strict";
import { test } from "node:test";

// The IPC entry point that the Tauri webview defines; @tauri-apps/api/core calls it.
const calls = [];
let answer = async () => null;
globalThis.window = {
  __TAURI_INTERNALS__: {
    invoke: async (cmd, args) => {
      calls.push({ cmd, args });
      return answer(cmd, args);
    },
  },
};
const { rpc, RpcError } = await import("./sclang.ts");

test("rpc sends the method and the params to the rpc command", async () => {
  answer = async () => ({ protocol: 3 });
  assert.deepEqual(await rpc("hello"), { protocol: 3 });
  assert.deepEqual(calls.at(-1), { cmd: "rpc", args: { method: "hello", params: undefined } });
  await rpc("eval", { code: "1 + 2", post: true });
  assert.deepEqual(calls.at(-1).args, { method: "eval", params: { code: "1 + 2", post: true } });
});

test("a failure becomes an RpcError with its code and data", async () => {
  answer = async () => {
    throw { code: -32000, message: "ERROR: boom", data: { class: "Error" } };
  };
  await assert.rejects(rpc("eval", { code: "x" }), (error) => {
    assert.ok(error instanceof RpcError);
    assert.deepEqual([error.code, error.message, error.data], [-32000, "ERROR: boom", { class: "Error" }]);
    return true;
  });
});

test("a rejection that is not a failure passes through", async () => {
  answer = async () => {
    throw "command rpc not found";
  };
  await assert.rejects(rpc("hello"), (error) => error === "command rpc not found");
});
