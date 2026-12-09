import assert from "node:assert/strict";

import { test } from "rstack/test";

import {
  columnRanges,
  cycleAt,
  cyclePosition,
  yZoomAt,
  yZoomPosition,
  zoomOf,
} from "./stethoscope.ts";

test("the cycle slider runs from bufsize frames down to 64, exponentially", () => {
  assert.equal(cycleAt(0, 4096), 4096);
  assert.equal(cycleAt(1, 4096), 64);
  assert.equal(cycleAt(0.5, 4096), 512);
  assert.equal(cycleAt(cyclePosition(1024, 4096), 4096), 1024);
  assert.deepEqual([zoomOf(1024), zoomOf(256)], [1, 4]);
});

test("the yZoom slider runs from 0.125 to 16, exponentially", () => {
  assert.equal(yZoomAt(0), 0.125);
  assert.equal(yZoomAt(1), 16);
  assert.ok(Math.abs(yZoomAt(0.5) - Math.SQRT2) < 1e-12);
  const yZoom = yZoomAt(yZoomPosition(1));
  assert.ok(Math.abs(yZoom - 1) < 1e-12);
});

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
