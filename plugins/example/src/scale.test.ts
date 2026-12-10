import assert from "node:assert/strict";

import { test } from "@rstest/core";

import {
  freqAt,
  MAX_FREQ,
  MIN_FREQ,
  oncePerFrame,
  panText,
  positionOf,
} from "./scale.ts";

test("the scale runs from 20 Hz to 20 kHz, exponentially", () => {
  assert.equal(freqAt(0), MIN_FREQ);
  assert.equal(Math.round(freqAt(1)), MAX_FREQ);
  assert.equal(Math.round(freqAt(0.5)), 632);
  const position = positionOf(freqAt(0.3));
  assert.ok(Math.abs(position - 0.3) < 1e-12);
});

/** Runs the first callback of `frames`, which must hold one. */
function runFrame(frames: (() => void)[]): void {
  const callback = frames.shift();
  assert.ok(callback, "no frame was requested");
  callback();
}

test("values sent within one frame go out once, with the last value", () => {
  const frames: (() => void)[] = [];
  const sent: number[] = [];
  const send = oncePerFrame<number>(
    (value) => sent.push(value),
    (callback) => frames.push(callback),
  );
  send(1);
  send(2);
  send(3);
  assert.equal(frames.length, 1);
  runFrame(frames);
  send(4);
  runFrame(frames);
  assert.deepEqual(sent, [3, 4]);
});

test("panText reads -0.5 as L 50, 0 as C and 0.5 as R 50, as Pan2 places them", () => {
  assert.deepEqual(
    [-0.5, 0, 0.5].map((pan) => panText(pan)),
    ["L 50", "C", "R 50"],
  );
});
