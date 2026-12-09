import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isErrorCode,
  isJson,
  notificationGuards,
  resultGuards,
} from "../../src/guards.ts";

import type { Guard } from "../../src/guards.ts";
import type {
  AnyMethodName,
  Json,
  NotificationMethod,
} from "../../src/protocol.ts";

const ref = {
  class: "Integer",
  string: "3",
  expandable: false,
  value: 3,
};

const method = {
  name: "ar",
  file: "Osc.sc",
  charPos: 1,
  args: [{ name: "freq", default: "440.0" }],
};

const classInfo = {
  name: "SinOsc",
  superclass: "PureUGen",
  file: "Osc.sc",
  charPos: 0,
  instVars: [],
  classVars: [],
  methods: [method],
  classMethods: [method],
  subclasses: [],
};

const hello = {
  protocol: 7,
  version: "3.14.1",
  ide: "rpc",
  langPort: 57120,
  pid: 1,
  transport: "udp",
  methods: ["eval"],
  apis: ["lsp.start"],
};

/** A valid result of each method of protocol.ts. */
const results: { [M in AnyMethodName]: Json } = {
  hello,
  methods: ["eval"],
  apis: ["lsp.start"],
  history: { started: true, lines: [{ time: 1, who: "me", code: "1 + 1" }] },
  eval: { ref, changed: [{ key: "a", ref: null }] },
  inspect: {
    ...ref,
    handle: 4,
    size: 1,
    offset: 0,
    total: 1,
    children: [{ key: 0, ref }],
    extra: { source: "{}" },
  },
  perform: { ...ref, handle: 5, truncated: true, error: "x" },
  release: { released: 1, live: 0 },
  roots: [{ name: "documents", ref }],
  pin: { name: "p" },
  unpin: { removed: true },
  subscribe: { subscription: "1", ref },
  unsubscribe: { removed: false },
  watchEnvironment: { enabled: true },
  classes: ["SinOsc"],
  classInfo,
  "lsp.available": true,
  "lsp.start": { hoverProvider: true },
  "lsp.message": null,
  "document.setCurrent": { uri: "file:///a.scd" },
};

/** Valid params of each notification of protocol.ts. */
const notifications: { [N in NotificationMethod]: Json } = {
  evalResult: {
    code: "1 + 2",
    ref: { class: "Integer", string: "3", expandable: false },
  },
  changed: { subscription: "1", ref },
  envChanged: { key: "a", ref: null },
  lsp: { message: "{}", more: true },
  unreachable: { message: "no sclang" },
};

/** A JSON value that no field of protocol.ts takes in place of `value`: an object for an array, else an array. */
function otherType(value: Json): Json {
  return Array.isArray(value) ? {} : [0];
}

/** Checks that `guard` takes `valid`, and refuses it with any one of its keys of another type, or without it. */
function checkFields(name: string, guard: Guard<unknown>, valid: Json) {
  assert.ok(guard(valid), `${name} refuses ${JSON.stringify(valid)}`);
  if (valid === null || typeof valid !== "object" || Array.isArray(valid)) {
    assert.ok(!guard(otherType(valid)), `${name} takes another type`);
    return;
  }
  for (const [key, value] of Object.entries(valid)) {
    const changed = { ...valid, [key]: otherType(value) };
    assert.ok(
      !guard(changed),
      `${name} takes ${key}: ${JSON.stringify(changed[key])}`,
    );
  }
}

test("each result guard takes a valid result, and refuses each field of another type", () => {
  // The result of lsp.start holds any JSON: its fields have no type to break.
  assert.ok(!resultGuards["lsp.start"]([]));
  assert.ok(!resultGuards["lsp.start"]("x"));
  for (const [name, valid] of Object.entries(results)) {
    if (name === "lsp.start") {
      continue;
    }
    const guard: Guard<unknown> | undefined = Object.entries(resultGuards).find(
      ([key]) => key === name,
    )?.[1];
    assert.ok(guard, `no guard for ${name}`);
    checkFields(name, guard, valid);
  }
});

test("each notification guard takes valid params, and refuses each field of another type", () => {
  for (const [name, valid] of Object.entries(notifications)) {
    const guard: Guard<unknown> | undefined = Object.entries(
      notificationGuards,
    ).find(([key]) => key === name)?.[1];
    assert.ok(guard, `no guard for ${name}`);
    checkFields(name, guard, valid);
  }
});

test("the guards refuse what protocol.ts does not allow beyond the types of the fields", () => {
  assert.ok(!resultGuards.hello({ ...hello, protocol: 8 }));
  assert.ok(!resultGuards.hello({ ...hello, transport: "tcp" }));
  assert.ok(!resultGuards.perform({ ...ref, truncated: false }));
  assert.ok(!resultGuards.methods(["eval", 1]));
  assert.ok(!resultGuards.eval({ ref, changed: [{ key: "a" }] }));
  assert.ok(
    !resultGuards.inspect({
      ...ref,
      offset: 0,
      total: 0,
      children: [{ key: null, ref }],
    }),
  );
  const { name, ...nameless } = classInfo;
  assert.ok(!resultGuards.classInfo(nameless), name);
  assert.ok(!notificationGuards.lsp({ message: "{}", more: "yes" }));
});

test("isJson takes JSON only", () => {
  assert.ok(isJson({ a: [1, "b", null, { c: false }] }));
  assert.ok(!isJson({ a: undefined }));
  assert.ok(!isJson([() => 1]));
  assert.ok(!isJson(new Map()));
});

test("isErrorCode takes the codes of protocol.ts only", () => {
  for (const code of [
    -32700, -32600, -32601, -32602, -32000, -32001, -32002, -32003, -32004,
  ]) {
    assert.ok(isErrorCode(code), String(code));
  }
  assert.ok(!isErrorCode(-32005));
  assert.ok(!isErrorCode("-32000"));
});
