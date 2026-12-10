import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { columnRanges } from "./stethoscope.ts";

test("each column holds the range of its frames and of the first frame of the next column", () => {
  const page = {
    scope: "1",
    page: 1,
    numChannels: 2,
    frames: 4,
    data: new Float32Array([9, 0, 9, 1, 9, -1, 9, 0.5]),
  };
  assert.deepEqual(
    columnRanges(page, 1, 2),
    new Float32Array([-1, 1, -1, 0.5]),
  );
  assert.deepEqual(columnRanges(page, 0, 1), new Float32Array([9, 9]));
  assert.deepEqual(
    columnRanges(page, 1, 8).subarray(0, 4),
    new Float32Array([0, 1, 0, 1]),
  );
});
