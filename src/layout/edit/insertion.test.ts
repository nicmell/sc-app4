import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { insertionIndex } from "./insertion.ts";

import type { Box } from "./insertion.ts";

/** A box of 10 by 10 px, whose top left corner is at `left`, `top`. */
function box(left: number, top: number): Box {
  return { left, top, right: left + 10, bottom: top + 10 };
}

test("the insertion index follows x in a row zone and y in a column zone", () => {
  const row = [box(0, 0), box(20, 0), box(40, 0)];
  assert.equal(insertionIndex(row, { x: 18, y: 5 }, "row"), 1);
  const column = [box(0, 0), box(0, 20), box(0, 40)];
  assert.equal(insertionIndex(column, { x: 5, y: 38 }, "column"), 2);
});

test("the insertion index in a grid counts the rows above the pointer", () => {
  const grid = [box(0, 0), box(20, 0), box(0, 20), box(20, 20)];
  assert.equal(insertionIndex(grid, { x: 2, y: 25 }, "grid"), 2);
  assert.equal(insertionIndex(grid, { x: 22, y: 25 }, "grid"), 3);
});
