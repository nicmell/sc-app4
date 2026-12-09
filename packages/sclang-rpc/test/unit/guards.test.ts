import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { resultGuards } from "../../src/guards.ts";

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

test("the hello of a quark of another protocol does not pass its guard", () => {
  assert.ok(resultGuards.hello(hello));
  assert.ok(!resultGuards.hello({ ...hello, protocol: 8 }));
});
