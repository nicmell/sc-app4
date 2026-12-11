import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { map } from "./spec.ts";

test("the exp warp maps 0.5 of 20 to 20000 to 632.4555", () => {
  // sclang 3.14.1 gives \freq.asSpec.map(0.5) as 632.45553203367581.
  const value = map({ minval: 20, maxval: 20000, warp: "exp", step: 0 }, 0.5);
  assert.ok(Math.abs(value - 632.455_532_033_675_8) < 1e-9, String(value));
});
