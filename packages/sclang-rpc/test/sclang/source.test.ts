// source.read, the api of the class files.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
