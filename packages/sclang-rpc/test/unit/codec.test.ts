import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeRequest, encodeStdin, LineDecoder } from "../../src/codec.ts";
import { decodeBlobMessage, decodeRequest } from "./fakes.ts";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

test("a request is the OSC message /rpc with the JSON as its only blob", () => {
  const json = '{"jsonrpc":"2.0","id":"7","method":"roots"}';
  const frame = encodeRequest(json);
  assert.equal(frame.length, 60);
  assert.equal(hex(frame.subarray(0, 16)), "2f72706300000000" + "2c620000" + "0000002b");
  assert.equal(hex(frame.subarray(16)), `${Buffer.from(json).toString("hex")}00`);
});

test("bytes for stdin are the OSC message /stdio/send with the bytes as its only blob", () => {
  const frame = encodeStdin(new TextEncoder().encode("1 + 2\f"));
  assert.equal(frame.length, 28);
  assert.equal(hex(frame.subarray(0, 20)), Buffer.from("/stdio/send\0,b\0\0").toString("hex") + "00000006");
  assert.equal(hex(frame.subarray(20)), Buffer.from("1 + 2\f\0\0").toString("hex"));
  assert.deepEqual(decodeBlobMessage(frame), { address: "/stdio/send", blob: new TextEncoder().encode("1 + 2\f") });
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
