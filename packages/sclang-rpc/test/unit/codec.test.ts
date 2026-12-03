import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeRequest, LineDecoder } from "../../src/codec.ts";
import { decodeRequest } from "./fakes.ts";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

test("a frame matches the example of the research", () => {
  const json = '{"jsonrpc":"2.0","id":"7","method":"roots"}';
  const frame = encodeRequest("9f2c", json);
  assert.equal(frame.length, 76);
  assert.equal(hex(frame.subarray(0, 32)), "00000048" + "2f74617572692f6970630000" + "2c736200" + "3966326300000000" + "0000002b");
  assert.equal(hex(frame.subarray(32)), `${Buffer.from(json).toString("hex")}00`);
});

test("a blob is padded to four bytes", () => {
  for (let size = 0; size < 8; size++) {
    const frame = encodeRequest("t", "x".repeat(size));
    assert.equal(frame.length % 4, 0, `size ${size}`);
    assert.equal(new DataView(frame.buffer).getUint32(0), frame.length - 4, `size ${size}`);
  }
});

test("a frame keeps the UTF-8 of the JSON", () => {
  const { token, message } = decodeRequest(encodeRequest("k", JSON.stringify({ code: '"città 😀"' })));
  assert.deepEqual([token, message], ["k", { code: '"città 😀"' }]);
});

test("lines and characters split between chunks come out whole", () => {
  const decoder = new LineDecoder();
  const bytes = new TextEncoder().encode('{"a":"é"}\n{"b":1}\n{"c"');
  assert.deepEqual(decoder.push(bytes.subarray(0, 7)), []);
  assert.deepEqual(decoder.push(bytes.subarray(7)), ['{"a":"é"}', '{"b":1}']);
  assert.deepEqual(decoder.push(new TextEncoder().encode(":2}\n")), ['{"c":2}']);
});
