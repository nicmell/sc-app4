import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { decodeOsc, encodeRequest } from "../../src/codec.ts";

import { decodeRequest, oscMessage } from "./fakes.ts";

test("a request is padded to four bytes, and keeps the UTF-8 of its JSON", () => {
  for (let size = 0; size < 8; size++) {
    const message = { code: `"città 😀"${"x".repeat(size)}` };
    const frame = encodeRequest(JSON.stringify(message));
    assert.equal(frame.length % 4, 0, `size ${size}`);
    assert.deepEqual(decodeRequest(frame).message, message);
  }
});

test("an OSC message gives its ints, floats, strings and blobs, past their padding", () => {
  const blob = new Uint8Array([1, 2, 3, 4, 5]);
  const message = oscMessage("/a/b", "ifsbs", [
    -7,
    0.5,
    "città 😀",
    blob,
    "after",
  ]);
  assert.deepEqual(decodeOsc(message), {
    address: "/a/b",
    args: [-7, 0.5, "città 😀", blob, "after"],
  });
  assert.deepEqual(decodeOsc(oscMessage("/none", "", [])), {
    address: "/none",
    args: [],
  });
});

test("a bundle, a line of JSON, an unknown type or a message cut short give nothing", () => {
  const whole = oscMessage("/rpc", "s", ['{"a":1}']);
  const blob = oscMessage("/b", "b", [new Uint8Array(8)]);
  assert.equal(decodeOsc(new TextEncoder().encode("#bundle\0")), undefined);
  assert.equal(
    decodeOsc(new TextEncoder().encode('{"jsonrpc":"2.0"}\n')),
    undefined,
  );
  assert.equal(
    decodeOsc(new TextEncoder().encode("/rpc\0\0\0\0,d\0\0\0\0\0\0\0\0\0\0")),
    undefined,
  );
  assert.equal(decodeOsc(whole.subarray(0, 14)), undefined);
  assert.equal(decodeOsc(blob.subarray(0, 14)), undefined);
  assert.equal(decodeOsc(oscMessage("/i", "i", [1]).subarray(0, 8)), undefined);
});
