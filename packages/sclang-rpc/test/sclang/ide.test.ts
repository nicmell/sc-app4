// The RPC of the quark with any IDE: without one, and with the classes of SC IDE.
import assert from "node:assert/strict";
import { test } from "node:test";

import { Session } from "./harness.ts";

const URI = "file:///untitled.scd";

test("the RPC answers without an IDE and without SCLANG_RPC_PORT", async () => {
  await using b = await Session.start("the_rpc_answers_without_an_ide", {
    ide: "none",
    env: { SCLANG_RPC_PORT: undefined },
  });
  const hello = await b.ok("hello");
  assert.deepEqual([hello.protocol, hello.ide], [7, "none"]);
  const port = await b.eval('"SCLANG_RPC_PORT".getenv');
  assert.equal(port.string, "nil");
  assert.equal(await b.value("1 + 2"), 3);
  assert.equal(await b.ok("lsp.available"), false);
  const lsp = await b.err("lsp.start", { capabilities: {} });
  assert.deepEqual(
    [lsp.code, lsp.message],
    [-32000, "the language server needs sclang -i rpc"],
  );
  const document = await b.err("document.setCurrent", { uri: URI });
  assert.deepEqual(
    [document.code, document.message],
    [-32000, "documents need sclang -i rpc"],
  );
  const roots: { name: string }[] = await b.ok("roots");
  assert.ok(
    roots.length > 0 && !roots.some((root) => root.name === "documents"),
    JSON.stringify(roots.map((root) => root.name)),
  );
});

test("with the classes of SC IDE, an unknown document leaves the current one alone", async () => {
  await using b = await Session.start(
    "with_the_classes_of_sc_ide_an_unknown_document_leaves_the_current_one_alone",
    { ide: "scqt" },
  );
  const hello = await b.ok("hello");
  assert.equal(hello.ide, "scqt");
  const current = await b.eval("Document.current");
  const document = await b.err("document.setCurrent", { uri: URI });
  assert.deepEqual(
    [document.code, document.message],
    [-32002, `${URI}: no such document`],
  );
  const after = await b.eval("Document.current");
  assert.equal(after.string, current.string);
  const roots = await b.ok("roots");
  assert.ok(roots.some((root) => root.name === "documents"));
});
