import assert from "node:assert/strict";
import { test } from "node:test";

import {
  freqAt,
  MAX_FREQ,
  MIN_FREQ,
  oncePerFrame,
  positionOf,
} from "./scale.ts";

test("the scale runs from 20 Hz to 20 kHz, exponentially", () => {
  assert.equal(freqAt(0), MIN_FREQ);
  assert.equal(Math.round(freqAt(1)), MAX_FREQ);
  assert.equal(Math.round(freqAt(0.5)), 632);
  assert.ok(Math.abs(positionOf(freqAt(0.3)) - 0.3) < 1e-12);
});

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
  frames.shift()!();
  send(4);
  frames.shift()!();
  assert.deepEqual(sent, [3, 4]);
});
