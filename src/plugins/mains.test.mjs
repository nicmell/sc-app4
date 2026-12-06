import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateMains } from "./mains.ts";

/** A connection like connectSclang: onClient calls a new listener with the client of now, then at every change. */
function fakeConnection() {
  let client;
  const listeners = new Set();
  return {
    listeners,
    connection: {
      onClient(listener) {
        listener(client);
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    setClient(next) {
      client = next;
      for (const listener of [...listeners]) listener(next);
    },
  };
}

/** A client that records the code of each eval, and rejects the code "fail" like sclang. */
function fakeClient() {
  const codes = [];
  return {
    codes,
    async request(method, params) {
      assert.equal(method, "eval");
      codes.push(params.code);
      if (params.code === "fail") throw new Error("ERROR: syntax error");
      return { ref: { class: "Nil", string: "nil" } };
    },
  };
}

const plugin = (id, main) => ({ entry: { id, url: `http://127.0.0.1:57131/plugins/${id}/` }, definition: { id, contributions: [], main } });

test("the mains run once, in the order of the catalog, at the first client that sclang answers", async () => {
  const { connection, setClient, listeners } = fakeConnection();
  const first = fakeClient();
  const next = fakeClient();
  const done = evaluateMains([plugin("a", "~a = 1"), plugin("b"), plugin("c", "~c = 3")], connection, assert.fail);
  setClient(undefined);
  setClient(first);
  await done;
  setClient(next);
  assert.deepEqual(first.codes, ["~a = 1", "~c = 3"]);
  assert.deepEqual(next.codes, []);
  assert.equal(listeners.size, 0);
});

test("with a client already there, the mains run at once", async () => {
  const { connection, setClient, listeners } = fakeConnection();
  const client = fakeClient();
  setClient(client);
  await evaluateMains([plugin("a", "~a = 1")], connection, assert.fail);
  assert.deepEqual(client.codes, ["~a = 1"]);
  assert.equal(listeners.size, 0);
});

test("a main that fails goes to onError, and the next one runs", async () => {
  const { connection, setClient } = fakeConnection();
  const client = fakeClient();
  setClient(client);
  const errors = [];
  await evaluateMains([plugin("a", "fail"), plugin("b", "~b = 2")], connection, (entry, error) => errors.push(`${entry.id}: ${error.message}`));
  assert.deepEqual(client.codes, ["fail", "~b = 2"]);
  assert.deepEqual(errors, ["a: ERROR: syntax error"]);
});
