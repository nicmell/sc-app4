import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeOsc, encodeRequest } from "../../src/codec.ts";

import { decodeRequest, oscMessage } from "./fakes.ts";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

test("a request is the OSC message /rpc with the JSON as its only blob", () => {
  const json = '{"jsonrpc":"2.0","id":"7","method":"roots"}';
  const frame = encodeRequest(json);
  assert.equal(frame.length, 60);
  assert.equal(
    hex(frame.subarray(0, 16)),
    // The address /rpc, the type tags ,b and the size of the blob.
    "2f727063000000002c6200000000002b",
  );
  assert.equal(
    hex(frame.subarray(16)),
    `${Buffer.from(json).toString("hex")}00`,
  );
});

test("a blob is padded to four bytes", () => {
  for (let size = 0; size < 8; size++) {
    assert.equal(encodeRequest("x".repeat(size)).length % 4, 0, `size ${size}`);
  }
});

test("a frame keeps the UTF-8 of the JSON", () => {
  const { message } = decodeRequest(
    encodeRequest(JSON.stringify({ code: '"città 😀"' })),
  );
  assert.deepEqual(message, { code: '"città 😀"' });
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
