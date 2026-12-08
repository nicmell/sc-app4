import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeScopePart, encodeRequest, LineDecoder } from "../../src/codec.ts";
import { decodeRequest, oscMessage, scopePart } from "./fakes.ts";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

test("a request is the OSC message /rpc with the JSON as its only blob", () => {
  const json = '{"jsonrpc":"2.0","id":"7","method":"roots"}';
  const frame = encodeRequest(json);
  assert.equal(frame.length, 60);
  assert.equal(hex(frame.subarray(0, 16)), "2f72706300000000" + "2c620000" + "0000002b");
  assert.equal(hex(frame.subarray(16)), `${Buffer.from(json).toString("hex")}00`);
});

test("a blob is padded to four bytes", () => {
  for (let size = 0; size < 8; size++) assert.equal(encodeRequest("x".repeat(size)).length % 4, 0, `size ${size}`);
});

test("a frame keeps the UTF-8 of the JSON", () => {
  const { message } = decodeRequest(encodeRequest(JSON.stringify({ code: '"città 😀"' })));
  assert.deepEqual(message, { code: '"città 😀"' });
});

test("lines and characters split between chunks come out whole", () => {
  const decoder = new LineDecoder();
  const bytes = new TextEncoder().encode('{"a":"é"}\n{"b":1}\n{"c"');
  assert.deepEqual(decoder.push(bytes.subarray(0, 7)), []);
  assert.deepEqual(decoder.push(bytes.subarray(7)), ['{"a":"é"}', '{"b":1}']);
  assert.deepEqual(decoder.push(new TextEncoder().encode(":2}\n")), ['{"c":2}']);
});

test("a part of a scope is the OSC message /scope with five ints, then the samples as big-endian floats", () => {
  const bytes = scopePart(3, 9, 2, 4, 6, [0.5, -0.25]);
  assert.equal(hex(bytes.subarray(0, 8)), "2f73636f70650000");
  assert.deepEqual(decodeScopePart(bytes), {
    scope: "3",
    page: 9,
    numChannels: 2,
    frames: 4,
    offset: 6,
    data: new Float32Array([0.5, -0.25]),
  });
});

test("another address, other type tags or a short message give no part", () => {
  assert.equal(decodeScopePart(oscMessage("/scopes", "iiiiif", [1, 1, 1, 1, 0, 0.5])), undefined);
  assert.equal(decodeScopePart(oscMessage("/scope", "iiiiis", [1, 1, 1, 1, 0, "x"])), undefined);
  assert.equal(decodeScopePart(oscMessage("/scope", "iiiif", [1, 1, 1, 0, 0.5])), undefined);
  const whole = scopePart(1, 1, 1, 2, 0, [0.5, 0.5]);
  assert.equal(decodeScopePart(whole.subarray(0, whole.length - 4)), undefined);
});
