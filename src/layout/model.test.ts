import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { move, parseLayout, ROOT_ZONE } from "./model.ts";

import type { LayoutData, LayoutNode } from "./model.ts";

/** A layout whose root holds `content`. */
function layout(content: LayoutNode[]): LayoutData {
  return { version: 1, root: { props: {} }, content };
}

/** A widget node with the id `id`. */
function widget(id: string): LayoutNode {
  return { type: "a/label", props: { id } };
}

/** A node of the element `type`, with the id `id` and `items` in its slot. */
function element(type: string, id: string, items: LayoutNode[]): LayoutNode {
  return { type, props: { id, items } };
}

test("move refuses a container inside its own subtree", () => {
  const section = element("Section", "section", [widget("a")]);
  const data = layout([element("Grid", "grid", [section])]);
  assert.throws(() =>
    move(data, "grid", { parent: "section", slot: "items" }, 0),
  );
  assert.throws(() => move(data, "grid", { parent: "grid", slot: "items" }, 0));
});

test("a move to a later index of the same zone lands at the index asked", () => {
  const data = layout([widget("a"), widget("b"), widget("c")]);
  const moved = move(data, "a", ROOT_ZONE, 2);
  assert.deepEqual(
    moved.content.map((node) => node.props.id),
    ["b", "a", "c"],
  );
});

test("refuses a layout with a duplicate id", () => {
  const nested = (id: string) => {
    const section = element("Section", "s", [widget(id)]);
    return JSON.stringify(layout([widget("a"), section]));
  };
  assert.doesNotThrow(() => parseLayout(nested("b")));
  assert.throws(() => parseLayout(nested("a")));
});
