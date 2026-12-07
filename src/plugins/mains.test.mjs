import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateMains } from "./mains.ts";

/** A connection like connectSclang: onStatus calls a new listener with the status of now, then at every change. */
function fakeConnection() {
  let status = { state: "connecting" };
  let client;
  const listeners = new Set();
  const setStatus = (next, nextClient) => {
    client = nextClient;
    status = next;
    for (const listener of [...listeners]) listener(next);
  };
  return {
    listeners,
    connection: {
      onStatus(listener) {
        listener(status);
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      ready: () => client,
    },
    setStatus,
    /** Makes `next` the client of a sclang with `pid` that answers hello. */
    setReady: (next, pid) => setStatus({ state: "ready", info: { pid } }, next),
  };
}

/** Lets the evaluations that wait run. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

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

const plugin = (id, main) => ({ entry: { id, url: `http://127.0.0.1:57131/plugins/${id}/` }, definition: { id, widgets: [], main } });

test("the mains run in the order of the catalog at the first answer of sclang, and not for a new WebSocket to it", async () => {
  const { connection, setStatus, setReady } = fakeConnection();
  const first = fakeClient();
  const next = fakeClient();
  evaluateMains([plugin("a", "~a = 1"), plugin("b"), plugin("c", "~c = 3")], connection, assert.fail);
  setStatus({ state: "starting" });
  setReady(first, 42);
  await settled();
  setStatus({ state: "bridge-gone", url: "ws://127.0.0.1:57131" });
  setReady(next, 42);
  await settled();
  assert.deepEqual(first.codes, ["~a = 1", "~c = 3"]);
  assert.deepEqual(next.codes, []);
});

test("a new sclang, with a new pid, runs the mains again", async () => {
  const { connection, setStatus, setReady } = fakeConnection();
  const first = fakeClient();
  const next = fakeClient();
  evaluateMains([plugin("a", "~a = 1")], connection, assert.fail);
  setReady(first, 42);
  setStatus({ state: "stopped", reason: "exited with code 0" });
  setReady(next, 43);
  await settled();
  assert.deepEqual([first.codes, next.codes], [["~a = 1"], ["~a = 1"]]);
});

test("with a ready sclang already there, the mains run at once, until the stop", async () => {
  const { connection, setReady, listeners } = fakeConnection();
  const client = fakeClient();
  setReady(client, 42);
  const stop = evaluateMains([plugin("a", "~a = 1")], connection, assert.fail);
  await settled();
  assert.deepEqual(client.codes, ["~a = 1"]);
  stop();
  assert.equal(listeners.size, 0);
});

test("a main that fails goes to onError, and the next one runs", async () => {
  const { connection, setReady } = fakeConnection();
  const client = fakeClient();
  setReady(client, 42);
  const errors = [];
  evaluateMains([plugin("a", "fail"), plugin("b", "~b = 2")], connection, (entry, error) => errors.push(`${entry.id}: ${error.message}`));
  await settled();
  assert.deepEqual(client.codes, ["fail", "~b = 2"]);
  assert.deepEqual(errors, ["a: ERROR: syntax error"]);
});
