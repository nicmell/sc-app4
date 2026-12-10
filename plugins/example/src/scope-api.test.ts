import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { ScopePages } from "./scope-api.ts";

import type { ScopePage } from "./scope-api.ts";

test("the parts of a page, in any order and with another scope between them, give one whole page", () => {
  const pages: ScopePage[] = [];
  const joiner = new ScopePages((page) => pages.push(page));
  joiner.push([2, 5, 2, 3, 4, 5, 6]);
  joiner.push([3, 1, 1, 1, 0, 9]);
  joiner.push([2, 5, 2, 3, 0, 1, 2, 3, 4]);
  assert.deepEqual(pages, [
    {
      scope: "3",
      page: 1,
      numChannels: 1,
      frames: 1,
      data: new Float32Array([9]),
    },
    {
      scope: "2",
      page: 5,
      numChannels: 2,
      frames: 3,
      data: new Float32Array([1, 2, 3, 4, 5, 6]),
    },
  ]);
});

test("a newer page drops an older one, and late, repeated or malformed parts go nowhere", () => {
  const pages: number[] = [];
  const joiner = new ScopePages((page) => pages.push(page.page));
  joiner.push([1, 1, 1, 4, 0, 0, 0]);
  joiner.push([1, 2, 1, 2, 0, 1, 1]);
  joiner.push([1, 1, 1, 4, 2, 0, 0]);
  joiner.push([1, 2, 1, 2, 0, 1, 1]);
  joiner.push([1, 3, 1, 2, 1, 1, 1]);
  joiner.push([1, 4, 1, 2, "x", 1, 1]);
  joiner.push([1, 4, 1, 2, 0, "y", 1]);
  assert.deepEqual(pages, [2]);
});
