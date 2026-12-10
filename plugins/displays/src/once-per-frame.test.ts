import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { oncePerFrame } from "./once-per-frame.ts";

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
