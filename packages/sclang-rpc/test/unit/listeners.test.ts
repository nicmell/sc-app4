import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { Listeners } from "../../src/listeners.ts";

test("a listener added during an emit waits for the next one", () => {
  const listeners = new Listeners<number>();
  const calls: string[] = [];
  listeners.add((value) => {
    calls.push(`a${value}`);
    if (value === 1) {
      listeners.add((next) => calls.push(`late${next}`));
    }
  });
  listeners.emit(1);
  listeners.emit(2);
  assert.deepEqual(calls, ["a1", "a2", "late2"]);
});

test("a listener removed during an emit still gets that one, and one that removes itself skips nobody", () => {
  const listeners = new Listeners<number>();
  const calls: string[] = [];
  let removeC: () => void = () => {
    assert.fail("removeC runs before add");
  };
  const removeA = listeners.add((value) => {
    calls.push(`a${value}`);
    removeA();
  });
  listeners.add((value) => {
    calls.push(`b${value}`);
    removeC();
  });
  removeC = listeners.add((value) => calls.push(`c${value}`));
  listeners.emit(1);
  listeners.emit(2);
  assert.deepEqual(calls, ["a1", "b1", "c1", "b2"]);
});
