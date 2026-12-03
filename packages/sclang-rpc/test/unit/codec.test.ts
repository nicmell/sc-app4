import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeRequest, LineDecoder } from "../../src/codec.ts";
import { decodeRequest } from "./fakes.ts";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

test("a request is the OSC message /tauri/ipc with the JSON as its only blob", () => {
  const json = '{"jsonrpc":"2.0","id":"7","method":"roots"}';
  const frame = encodeRequest(json);
  assert.equal(frame.length, 64);
  assert.equal(hex(frame.subarray(0, 20)), "2f74617572692f6970630000" + "2c620000" + "0000002b");
  assert.equal(hex(frame.subarray(20)), `${Buffer.from(json).toString("hex")}00`);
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
