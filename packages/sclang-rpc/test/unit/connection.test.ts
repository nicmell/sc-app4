import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { statusLight } from "../../src/connection.ts";

import type { Status } from "../../src/connection.ts";

test("statusLight lights a ready sclang, blinks while the page connects, and gives every other state the error light", () => {
  const ready: Status = {
    state: "ready",
    info: {
      protocol: 7,
      version: "3.14.1",
      ide: "sc-app",
      langPort: 57120,
      pid: 1,
      transport: "udp",
      methods: [],
      apis: [],
    },
  };
  const statuses: Status[] = [
    ready,
    { state: "connecting" },
    { state: "sclang-gone" },
    { state: "bridge-gone", url: "ws://127.0.0.1:57131" },
    { state: "replaced" },
    { state: "failed", message: "boom" },
  ];
  assert.deepEqual(
    statuses.map((status) => statusLight(status)),
    ["on", "waiting", "error", "error", "error", "error"],
  );
});
