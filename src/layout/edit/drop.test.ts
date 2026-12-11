import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { newNode, ROOT_ZONE } from "../model.ts";

import { applyDrop } from "./drop.ts";

import type { LayoutData, LayoutNode } from "../model.ts";

/** A layout whose root holds `content`. */
function layout(content: LayoutNode[]): LayoutData {
  return { version: 1, root: { props: {} }, content };
}

test("a canceled drag leaves the layout unchanged", () => {
  const data = layout([
    { type: "a/label", props: { id: "label" } },
    { type: "Section", props: { id: "section", items: [] } },
  ]);
  const target = { zone: { parent: "section", slot: "items" }, index: 0 };
  assert.equal(
    applyDrop(data, { source: { move: "label" }, target, canceled: true }),
    data,
  );
  assert.equal(
    applyDrop(data, {
      source: { add: newNode("a/label", {}) },
      target,
      canceled: true,
    }),
    data,
  );
});

test("a palette drop inserts a node with its own copy of the default props", () => {
  const defaults = { label: "Pan", range: [0, 1] };
  const drop = (data: LayoutData, index: number) =>
    applyDrop(data, {
      source: { add: newNode("a/knob", defaults) },
      target: { zone: ROOT_ZONE, index },
      canceled: false,
    });
  const [first, second] = drop(drop(layout([]), 0), 1).content;
  assert.ok(first && second);
  assert.notEqual(first.props.id, second.props.id);
  assert.notEqual(first.props["range"], second.props["range"]);
  assert.notEqual(first.props["range"], defaults.range);
  assert.deepEqual(first.props["range"], [0, 1]);
});
