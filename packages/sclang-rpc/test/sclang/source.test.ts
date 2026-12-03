// source.read, the api of the class files.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Session } from "./harness.ts";

test("source.read returns the text of a class file", async () => {
  await using b = await Session.start("source_read_returns_the_text_of_a_class_file");
  const info = await b.ok("classInfo", { name: "SinOsc" });
  assert.equal(await b.ok("source.read", { path: info.file }), readFileSync(info.file, "utf8"));
  assert.equal((await b.err("source.read", { path: "Osc.sc" })).code, -32602);
  assert.equal((await b.err("source.read", { path: "/etc/hosts" })).code, -32602);
  assert.equal((await b.err("source.read", { path: "/nope/Missing.sc" })).code, -32002);
});

test("source.read of a file larger than a datagram answers -32004", async () => {
  await using b = await Session.start("source_read_of_a_file_larger_than_a_datagram_answers_32004");
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-")), "Large.sc");
  writeFileSync(file, `// ${"x".repeat(70_000)}\n`);
  const error = await b.err("source.read", { path: file });
  assert.equal(error.code, -32004);
  assert.match(error.message, /^response too large: \d+ bytes$/);
});
