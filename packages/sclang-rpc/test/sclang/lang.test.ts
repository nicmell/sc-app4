// The methods of Lang: eval, history, classes and classInfo.
import assert from "node:assert/strict";
import { test } from "node:test";

import { handle, Session } from "./harness.ts";

test("eval returns the result and the changed variables", async () => {
  await using b = await Session.start(
    "eval_returns_the_result_and_the_changed_variables",
  );
  const result = await b.ok("eval", { code: "1 + 2" });
  assert.deepEqual(result, {
    ref: { class: "Integer", string: "3", value: 3, expandable: false },
    changed: [],
  });
  const list = await b.eval("[1, 2]");
  assert.deepEqual([list.class, list.size], ["Array", 2]);
  handle(list);

  const created = (await b.ok("eval", { code: "~a = 1; ~b = List[]" })).changed;
  assert.deepEqual(
    [created[0]?.key, created[0]?.ref?.value, created[1]?.key],
    ["a", 1, "b"],
  );
  const replaced = (await b.ok("eval", { code: "~a = 2; ~b = nil" })).changed;
  assert.equal(replaced[0]?.ref?.value, 2);
  assert.deepEqual(replaced[1], { key: "b", ref: null });
  const inPlace = await b.ok("eval", { code: "~c = List[]; nil" });
  assert.equal(inPlace.changed.length, 1);
  assert.deepEqual(
    (await b.ok("eval", { code: "~c.add(1); nil" })).changed,
    [],
  );
});

test("eval posts only on request", async () => {
  await using b = await Session.start("eval_posts_only_on_request");
  await b.ok("eval", { code: "12345 + 1" });
  await b.ok("eval", { code: "99999 + 1", post: true });
  await b.postContaining("-> 100000");
  assert.ok(!b.post.includes("-> 12346"));
});

test("eval sets the path and the document", async () => {
  await using b = await Session.start("eval_sets_the_path_and_the_document");
  const path = await b.ok("eval", {
    code: "thisProcess.nowExecutingPath",
    path: "/tmp/song.scd",
  });
  assert.equal(path.ref.value, "/tmp/song.scd");
  assert.equal((await b.eval("thisProcess.nowExecutingPath")).value, null);

  const set = await b.ok("eval", { code: "~local = 5", document: "doc1" });
  assert.equal(set.changed[0]?.key, "local");
  assert.equal(
    (await b.ok("eval", { code: "~local", document: "doc1" })).ref.value,
    5,
  );
  assert.equal((await b.eval("~local")).value, null);
});

test("eval applies the preprocessor and keeps UTF-8", async () => {
  await using b = await Session.start(
    "eval_applies_the_preprocessor_and_keeps_utf8",
  );
  await b.eval(
    'thisProcess.interpreter.preProcessor = { |code| code.replace("ONE", "1") }; nil',
  );
  assert.equal((await b.eval("ONE + ONE")).value, 2);
  await b.eval("thisProcess.interpreter.preProcessor = nil");
  const text = await b.eval('"café ü"');
  assert.deepEqual([text.value, text.string], ["café ü", "café ü"]);
});

test("eval reports errors", async () => {
  await using b = await Session.start("eval_reports_errors");
  const syntax = await b.err("eval", { code: "1 +" });
  assert.equal(syntax.code, -32001);
  await b.postContaining("syntax error", 3000);
  const runtime = await b.err("eval", { code: "nil.foo" });
  assert.equal(runtime.code, -32000);
  assert.deepEqual(runtime.data, { class: "DoesNotUnderstandError" });
  assert.ok(runtime.message.includes("foo"), runtime.message);
  assert.equal((await b.err("eval", {}, "invalid")).code, -32602);
});

test("history lists the newest lines first", async () => {
  await using b = await Session.start("history_lists_the_newest_lines_first");
  const logs =
    '(Platform.userAppSupportDir +/+ "HistoryLogs/*").pathMatch.size';
  const files = (await b.eval(logs)).value;
  // History.start and keepsLog would write a log file into the user's HistoryLogs folder.
  await b.eval(
    'History.keepsLog = false; History.clear; History.enter("1 + 1"); History.enter("2 + 2", \\you); nil',
  );
  const history = await b.ok("history");
  assert.equal(history.started, false);
  assert.deepEqual(
    history.lines.map((line: any) => [line.code, line.who]),
    [
      ["2 + 2", "you"],
      ["1 + 1", "me"],
    ],
  );
  assert.equal(typeof history.lines[0]?.time, "number");
  const latest = await b.ok("history", { limit: 1 });
  assert.equal(latest.lines.length, 1);
  assert.equal((await b.eval(logs)).value, files);
});

test("classes and classInfo describe the library", async () => {
  await using b = await Session.start(
    "classes_and_class_info_describe_the_library",
  );
  const classes: string[] = await b.ok("classes");
  for (const name of ["Object", "RPC", "BrokenPrint"]) {
    assert.ok(classes.includes(name), `${name} missing`);
  }
  assert.ok(!classes.some((name) => name.startsWith("Meta_")));

  const info = await b.ok("classInfo", { name: "SinOsc" });
  assert.equal(info.name, "SinOsc");
  assert.equal(typeof info.superclass, "string");
  assert.ok(info.file.endsWith("Osc.sc"), info.file);
  const ar = info.classMethods.find((method) => method.name === "ar");
  assert.deepEqual(ar?.args[0], { name: "freq", default: "440.0" });
  const unknown = await b.err("classInfo", { name: "Nope" });
  assert.deepEqual([unknown.code, unknown.message], [-32602, "unknown class"]);
});
