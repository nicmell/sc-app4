// The methods of Objects: inspect, perform, release, roots, pins and subscriptions.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isRecord } from "../../src/guards.ts";

import { handle, Session } from "./harness.ts";

import type { Json } from "../../src/protocol.ts";

interface Child {
  key: number | string;
  ref: any;
}

test("inspect lists children by kind", async () => {
  await using b = await Session.start("inspect_lists_children_by_kind");
  await b.eval(
    "~arr = (1..10); ~dict = (b: 2, a: 1, c: 3); ~set = Set[1, 2]; ~point = Point(1, 2); nil",
  );
  const page = await b.ok("inspect", {
    target: { env: "arr" },
    offset: 2,
    limit: 3,
  });
  assert.deepEqual([page.total, page.offset, page.size], [10, 2, 10]);
  assert.deepEqual(
    page.children.map((c: Child) => [c.key, c.ref.value]),
    [
      [2, 3],
      [3, 4],
      [4, 5],
    ],
  );

  const dict = await b.ok("inspect", { target: { env: "dict" } });
  assert.deepEqual(
    dict.children.map((c: Child) => c.key),
    ["a", "b", "c"],
  );

  const set = await b.ok("inspect", { target: { env: "set" } });
  assert.deepEqual(
    [set.total, set.children.map((c: Child) => c.ref.value).sort()],
    [2, [1, 2]],
  );

  const point = await b.ok("inspect", { target: { env: "point" } });
  assert.deepEqual(
    point.children.map((c: Child) => [c.key, c.ref.value]),
    [
      ["x", 1],
      ["y", 2],
    ],
  );

  await b.eval("~r = EnvironmentRedirect(Environment[\\k -> 1]); nil");
  const redirect = await b.ok("inspect", { target: { env: "r" } });
  assert.deepEqual(redirect.children, [
    {
      key: "k",
      ref: { class: "Integer", string: "1", value: 1, expandable: false },
    },
  ]);
});

test("inspect adds extra data and survives broken objects", async () => {
  await using b = await Session.start(
    "inspect_adds_extra_data_and_survives_broken_objects",
  );
  await b.eval(
    "~f = { |a, b| a + b }; ~def = SynthDef(\\test, { |freq = 440| Out.ar(0, SinOsc.ar(freq)) }); ~broken = BrokenPrint.new; nil",
  );
  const detail = await b.ok("inspect", { target: { env: "f" } });
  assert.deepEqual(detail.extra, {
    source: "{ |a, b| a + b }",
    args: ["a", "b"],
  });
  const def = await b.ok("inspect", { target: { env: "def" } });
  const controls = def.extra?.["controls"];
  assert.ok(Array.isArray(controls), JSON.stringify(def.extra));
  const control = controls[0];
  assert.ok(isRecord(control), JSON.stringify(controls));
  assert.deepEqual([control["name"], control["default"]], ["freq", 440]);

  await b.eval(
    'RPC.addDescriber(\\Point, { |p| Error("no describer").throw }); ~point = Point(1, 2); nil',
  );
  const point = await b.ok("inspect", { target: { env: "point" } });
  const describerError = point.extra?.["describerError"];
  assert.ok(
    typeof describerError === "string" &&
      describerError.includes("no describer"),
    JSON.stringify(point),
  );

  const broken = await b.ok("inspect", { target: { env: "broken" } });
  assert.equal(broken.string, "a BrokenPrint");
  assert.ok(broken.error?.includes("broken printOn"), JSON.stringify(broken));
});

test("inspect returns the pages that fit in a datagram, and errors", async () => {
  await using b = await Session.start(
    "inspect_returns_the_pages_that_fit_in_a_datagram_and_errors",
  );
  await b.eval("~big = (1..3000); nil");
  const page = await b.ok("inspect", { target: { env: "big" }, limit: 500 });
  assert.deepEqual(
    [page.children.length, page.children[499]?.ref.value],
    [500, 500],
  );
  const whole = await b.err("inspect", { target: { env: "big" }, limit: 3000 });
  assert.equal(whole.code, -32004);

  assert.equal(
    (await b.err("inspect", { target: { handle: 99999 } })).code,
    -32002,
  );
  const missing = await b.ok("inspect", { target: { env: "missing" } });
  assert.deepEqual([missing.class, missing.total], ["Nil", 0]);
  assert.equal(
    (await b.err("inspect", { target: "x" }, "invalid")).code,
    -32602,
  );
  assert.equal(
    (await b.err("inspect", { target: {} }, "invalid")).code,
    -32602,
  );
});

test("perform reaches every target kind", async () => {
  await using b = await Session.start("perform_reaches_every_target_kind");
  await b.eval(
    "~notes = List[60, 62]; x = Set[1, 2]; ~chord = [60, 64, 67]; nil",
  );
  const notes = await b.ok("perform", {
    target: { env: "notes" },
    selector: "add",
    args: [{ int: 64 }],
  });
  assert.equal(notes.string, "List[60, 62, 64]");
  const same = await b.ok("perform", {
    target: { env: "notes" },
    selector: "value",
  });
  assert.equal(handle(same), handle(notes));
  const size = await b.ok("perform", {
    target: { handle: handle(notes) },
    selector: "size",
  });
  assert.equal(size.value, 3);
  const has = await b.ok("perform", {
    target: { interp: "x" },
    selector: "includes",
    args: [{ int: 2 }],
  });
  assert.equal(has.value, true);

  await b.ok("eval", { code: "~local = [1]", document: "doc1" });
  const local = await b.ok("perform", {
    target: { env: "local", document: "doc1" },
    selector: "size",
  });
  assert.equal(local.value, 1);

  await b.ok("pin", { target: { env: "chord" }, name: "c" });
  const up = await b.ok("perform", {
    target: { pin: "c" },
    selector: "+",
    args: [{ int: 12 }],
  });
  assert.equal(up.string, "[72, 76, 79]");

  const kwargs = { size: { int: 3 }, start: { int: 10 }, step: { int: 5 } };
  const series = await b.ok("perform", {
    target: { class: "Array" },
    selector: "series",
    kwargs,
  });
  assert.equal(series.string, "[10, 15, 20]");
});

test("perform decodes every value tag", async () => {
  await using b = await Session.start("perform_decodes_every_value_tag");
  await b.eval("~echo = { |...args| args }; ~notes = List[1]; nil");
  const args: Json[] = [
    { nil: true },
    { bool: true },
    { int: 3 },
    { float: 2.5 },
    { str: "x" },
    { sym: "s" },
    { array: [{ int: 1 }, { str: "y" }] },
    { ref: { env: "notes" } },
  ];
  const echoed = await b.ok("perform", {
    target: { env: "echo" },
    selector: "value",
    args,
  });
  const detail = await b.ok("inspect", { target: { handle: handle(echoed) } });
  const children: Child[] = detail.children;
  assert.deepEqual(
    children.map((c) => c.ref.class),
    ["Nil", "True", "Integer", "Float", "String", "Symbol", "Array", "List"],
  );
  assert.deepEqual(
    children.slice(0, 6).map((c) => c.ref.value),
    [null, true, 3, 2.5, "x", "s"],
  );
  assert.equal(children[6]?.ref.string, "[1, y]");
});

test("perform reports errors", async () => {
  await using b = await Session.start("perform_reports_errors");
  await b.eval("~notes = List[1]; nil");
  const unknown = await b.err("perform", {
    target: { env: "notes" },
    selector: "nope",
  });
  assert.deepEqual(
    [unknown.code, unknown.data],
    [-32000, { class: "DoesNotUnderstandError" }],
  );
  assert.equal(
    (await b.ok("perform", { target: { env: "missing" }, selector: "isNil" }))
      .value,
    true,
  );
  const twoTags = {
    target: { env: "notes" },
    selector: "add",
    args: [{ int: 1, str: "x" }],
  };
  assert.equal((await b.err("perform", twoTags, "invalid")).code, -32602);
  const badTag = {
    target: { env: "notes" },
    selector: "add",
    args: [{ foo: 1 }],
  };
  assert.equal((await b.err("perform", badTag, "invalid")).code, -32602);
  const badLetter = { target: { interp: "xy" }, selector: "size" };
  assert.equal((await b.err("perform", badLetter, "invalid")).code, -32002);
  assert.equal(
    (await b.err("perform", { target: { env: "notes" } }, "invalid")).code,
    -32602,
  );
  const unset = await b.ok("perform", {
    target: { interp: "q" },
    selector: "isNil",
  });
  assert.equal(unset.value, true);
});

test("release frees handles", async () => {
  await using b = await Session.start("release_frees_handles");
  const first = handle(await b.eval("[1]"));
  const second = handle(await b.eval("[2]"));
  const released = await b.ok("release", { handles: [first] });
  assert.equal(released.released, 1);
  assert.equal(
    (await b.err("inspect", { target: { handle: first } })).code,
    -32002,
  );
  const live = released.live;
  assert.ok(live >= 1);
  assert.deepEqual(await b.ok("release", { all: true }), {
    released: live,
    live: 0,
  });
  assert.equal(
    (await b.err("inspect", { target: { handle: second } })).code,
    -32002,
  );

  await b.eval("~keep = [3]; nil");
  const old = handle(await b.eval("~keep"));
  await b.ok("release", { handles: [old] });
  assert.notEqual(handle(await b.eval("~keep")), old);
  assert.equal((await b.err("release", {}, "invalid")).code, -32602);
});

test("roots list the starting points", async () => {
  await using b = await Session.start("roots_list_the_starting_points");
  const roots = await b.ok("roots");
  const expected = [
    "currentEnvironment",
    "topEnvironment",
    "interpreter",
    "pins",
    "documents",
    "Ndef",
    "Pdef",
    "Tdef",
    "Pdefn",
    "Fdef",
  ];
  assert.deepEqual(
    roots.map((root: any) => root.name),
    expected,
  );
  for (const root of roots) {
    handle(root.ref);
  }
});

test("pin keeps the object and unpin drops it", async () => {
  await using b = await Session.start(
    "pin_keeps_the_object_and_unpin_drops_it",
  );
  await b.eval("~notes = List[1]; nil");
  assert.deepEqual(await b.ok("pin", { target: { env: "notes" }, name: "n" }), {
    name: "n",
  });
  await b.eval("~notes = List[2]; nil");
  const first = await b.ok("perform", {
    target: { pin: "n" },
    selector: "first",
  });
  assert.equal(first.value, 1);
  assert.deepEqual(await b.ok("unpin", { name: "n" }), { removed: true });
  assert.deepEqual(await b.ok("unpin", { name: "n" }), { removed: false });
  assert.equal(
    (await b.err("perform", { target: { pin: "n" }, selector: "first" })).code,
    -32002,
  );
});

test("subscribe notifies changes until unsubscribe", async () => {
  await using b = await Session.start(
    "subscribe_notifies_changes_until_unsubscribe",
  );
  await b.eval("~v = 1; nil");
  const subscribed = await b.ok("subscribe", {
    target: { env: "v" },
    dt: 0.05,
  });
  assert.equal(subscribed.ref.value, 1);
  const id = subscribed.subscription;
  await b.eval("~v = 2; nil");
  const changed: any = await b.notification("changed", 3000);
  assert.deepEqual([changed.subscription, changed.ref.value], [id, 2]);
  await b.eval("~v = List[]; nil");
  assert.equal((await b.notification("changed", 3000)).ref.class, "List");

  assert.deepEqual(await b.ok("unsubscribe", { subscription: id }), {
    removed: true,
  });
  await b.eval("~v = 3; nil");
  await b.noNotification("changed", 500);
  assert.deepEqual(await b.ok("unsubscribe", { subscription: "nope" }), {
    removed: false,
  });
});

test("subscribe follows the result of a selector", async () => {
  await using b = await Session.start(
    "subscribe_follows_the_result_of_a_selector",
  );
  // Point responds to x and 220 does not.
  await b.eval("~p = Point(1, 2); ~l = List[10, 20]; nil");
  const point = await b.ok("subscribe", {
    target: { env: "p" },
    selector: "x",
    dt: 0.05,
  });
  assert.equal(point.ref.value, 1);
  await b.eval("~p.x = 5; nil");
  assert.deepEqual(await b.notification("changed", 3000), {
    subscription: point.subscription,
    ref: { class: "Integer", string: "5", value: 5, expandable: false },
  });
  await b.eval("~p = 220; nil");
  assert.deepEqual(await b.notification("changed", 3000), {
    subscription: point.subscription,
    ref: { class: "Nil", string: "nil", value: null, expandable: false },
  });

  const at = await b.ok("subscribe", {
    target: { env: "l" },
    selector: "at",
    args: [{ int: 1 }],
    dt: 0.05,
  });
  assert.equal(at.ref.value, 20);
  await b.eval("~l.put(1, 30); nil");
  const changed: any = await b.notification("changed", 3000);
  assert.deepEqual(
    [changed.subscription, changed.ref.value],
    [at.subscription, 30],
  );

  const kwargs = { size: { int: 3 }, start: { int: 10 }, step: { int: 5 } };
  const series = await b.ok("subscribe", {
    target: { class: "Array" },
    selector: "series",
    kwargs,
    dt: 0.05,
  });
  assert.equal(series.ref.string, "[10, 15, 20]");
  await b.noNotification("changed", 300);
});

test("subscribe reads a missing ~variable as nil", async () => {
  await using b = await Session.start(
    "subscribe_reads_a_missing_variable_as_nil",
  );
  const subscribed = await b.ok("subscribe", {
    target: { env: "later" },
    dt: 0.05,
  });
  assert.deepEqual(subscribed.ref, {
    class: "Nil",
    string: "nil",
    value: null,
    expandable: false,
  });
  await b.eval("~later = 3; nil");
  const changed: any = await b.notification("changed", 3000);
  assert.deepEqual(
    [changed.subscription, changed.ref.value],
    [subscribed.subscription, 3],
  );
});

test("an error in the selector stops the subscription until Cmd+.", async () => {
  await using b = await Session.start(
    "an_error_in_the_selector_stops_the_subscription_until_cmd_period",
  );
  await b.eval("~f = { 1 }; nil");
  const subscribed = await b.ok("subscribe", {
    target: { env: "f" },
    selector: "value",
    dt: 0.05,
  });
  assert.equal(subscribed.ref.value, 1);
  const from = b.post.length;
  await b.eval('~f = { Error("no state").throw }; nil');
  await b.postContaining("ERROR: no state", 3000, from);
  await b.eval("~f = { 2 }; nil");
  await b.noNotification("changed", 300);
  await b.eval("thisProcess.stop; nil");
  // As in any SkipJack, the check that the error stopped goes on with the error as its result.
  const resumed: any = await b.notification("changed", 3000);
  assert.deepEqual(
    [resumed.subscription, resumed.ref.class],
    [subscribed.subscription, "Error"],
  );
  const changed: any = await b.notification("changed", 3000);
  assert.deepEqual(
    [changed.subscription, changed.ref.value],
    [subscribed.subscription, 2],
  );
});

test("watchEnvironment pushes assignments", async () => {
  await using b = await Session.start("watch_environment_pushes_assignments");
  assert.deepEqual(await b.ok("watchEnvironment", { enabled: true }), {
    enabled: true,
  });
  await b.eval("~w = 42; nil");
  const changed: any = await b.notification("envChanged", 3000);
  assert.deepEqual([changed.key, changed.ref.value], ["w", 42]);
  await b.eval("~w = nil; nil");
  assert.deepEqual(await b.notification("envChanged", 3000), {
    key: "w",
    ref: null,
  });

  assert.deepEqual(await b.ok("watchEnvironment", { enabled: false }), {
    enabled: false,
  });
  await b.eval("~w = 1; nil");
  await b.noNotification("envChanged", 500);
  assert.equal(
    (await b.eval("currentEnvironment === topEnvironment")).value,
    true,
  );
});
