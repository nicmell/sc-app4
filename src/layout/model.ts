import { isJsonObject, isRecord } from "sclang-rpc";

import type { Json, JsonObject } from "sclang-rpc";

/** The version of the format of layout.json. */
export const LAYOUT_VERSION = 1;

/** The props of a node: JSON values, with an array of nodes in each slot of an element. */
export interface NodeProps {
  [name: string]: Json;
  /** The id of the node, once in the layout. */
  id: string;
}

/** A node of the layout: an element of the app, such as `Grid`, or a widget of a plugin, such as `controls/knob`. */
export interface LayoutNode extends JsonObject {
  type: string;
  props: NodeProps;
}

/** The content of layout.json. */
export interface LayoutData {
  version: typeof LAYOUT_VERSION;
  root: { props: JsonObject };
  content: LayoutNode[];
}

/** A place that holds nodes: the slot `slot` of the node `parent`, or the content of the root when `parent` is null. */
export interface Zone {
  parent: string | null;
  slot: string;
}

/** The zone of the root. */
export const ROOT_ZONE: Zone = { parent: null, slot: "content" };

/** The slots of each element, by its type. Any other type has none. */
const SLOTS = new Map<string, readonly string[]>([
  ["Grid", ["items"]],
  ["Flex", ["items"]],
  ["Section", ["items"]],
]);

/** The slots of the nodes of `type`. */
export function slotsOf(type: string): readonly string[] {
  return SLOTS.get(type) ?? [];
}

/** A new id of a node. */
export function newId(): string {
  return globalThis.crypto.randomUUID();
}

/** A node of `type` with a new id, and a copy of `defaultProps` that it shares with no other node. */
export function newNode(type: string, defaultProps: JsonObject): LayoutNode {
  return { type, props: { ...structuredClone(defaultProps), id: newId() } };
}

function hasNodeShape(value: unknown): value is LayoutNode {
  return (
    isRecord(value) &&
    typeof value["type"] === "string" &&
    isRecord(value["props"]) &&
    typeof value["props"]["id"] === "string"
  );
}

/** The nodes of the slot `slot` of `node`: none when the slot is empty or missing. */
export function slotNodes(node: LayoutNode, slot: string): LayoutNode[] {
  const nodes = node.props[slot];
  return Array.isArray(nodes) ? nodes.filter((item) => hasNodeShape(item)) : [];
}

/** The fields of the place of `node` in its parent, `props.layout`. */
export function layoutOf(node: LayoutNode): JsonObject {
  const layout = node.props["layout"];
  return isJsonObject(layout) ? layout : {};
}

/** Throws unless `value`, at `path` in the layout, is a list of valid nodes whose ids `ids` does not hold yet. */
function checkNodes(
  value: unknown,
  path: string,
  ids: Set<string>,
): asserts value is LayoutNode[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${path} is not a list of nodes`);
  }
  for (const [index, node] of value.entries()) {
    const at = `${path}[${index}]`;
    if (!hasNodeShape(node) || !isJsonObject(node.props)) {
      throw new TypeError(`${at} is not a node with a type and a props.id`);
    }
    const { id } = node.props;
    if (ids.has(id)) {
      throw new Error(`${at}: the id ${id} names two nodes`);
    }
    ids.add(id);
    for (const slot of slotsOf(node.type)) {
      const nodes = node.props[slot];
      if (nodes !== undefined) {
        checkNodes(nodes, `${at}.props.${slot}`, ids);
      }
    }
    const layout = node.props["layout"];
    if (layout !== undefined && !isJsonObject(layout)) {
      throw new TypeError(`${at}.props.layout is not an object`);
    }
  }
}

/** The layout of the text of layout.json. Throws when the text is not a layout of this version. */
export function parseLayout(text: string): LayoutData {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || value["version"] !== LAYOUT_VERSION) {
    throw new Error(`the layout is not of version ${LAYOUT_VERSION}`);
  }
  const root = value["root"];
  if (!isRecord(root) || !isJsonObject(root["props"])) {
    throw new TypeError("the root of the layout has no props");
  }
  const content = value["content"];
  checkNodes(content, "content", new Set());
  return { version: LAYOUT_VERSION, root: { props: root["props"] }, content };
}

/** Each node of `nodes` and of their slots, with the zone that holds it and its index there. */
function* walk(
  nodes: LayoutNode[],
  zone: Zone,
): Generator<{ node: LayoutNode; zone: Zone; index: number }> {
  for (const [index, node] of nodes.entries()) {
    yield { node, zone, index };
    for (const slot of slotsOf(node.type)) {
      yield* walk(slotNodes(node, slot), { parent: node.props.id, slot });
    }
  }
}

/** The node `id` of `data`, with the zone that holds it and its index there. */
export function find(
  data: LayoutData,
  id: string,
): { node: LayoutNode; zone: Zone; index: number } | undefined {
  for (const found of walk(data.content, ROOT_ZONE)) {
    if (found.node.props.id === id) {
      return found;
    }
  }
  return undefined;
}

function sameZone(a: Zone, b: Zone): boolean {
  return a.parent === b.parent && a.slot === b.slot;
}

/** Throws unless `zone` is the root or a slot of a node of `data`. */
function checkZone(data: LayoutData, zone: Zone): void {
  if (sameZone(zone, ROOT_ZONE)) {
    return;
  }
  const parent = zone.parent === null ? undefined : find(data, zone.parent);
  if (!parent || !slotsOf(parent.node.type).includes(zone.slot)) {
    throw new Error(
      `the layout has no zone ${zone.slot} of ${String(zone.parent)}`,
    );
  }
}

/** The node `id` of `data`. Throws when `data` has none. */
function locate(
  data: LayoutData,
  id: string,
): { node: LayoutNode; zone: Zone; index: number } {
  const result = find(data, id);
  if (!result) {
    throw new Error(`the layout has no node ${id}`);
  }
  return result;
}

/** `node`, with `change` applied to the nodes of `target` if it is one of its slots, or inside them. */
function updateSlots(
  node: LayoutNode,
  target: Zone,
  change: (nodes: LayoutNode[]) => LayoutNode[],
): LayoutNode {
  let { props } = node;
  for (const slot of slotsOf(node.type)) {
    const nodes = slotNodes(node, slot);
    const next = updateZone(
      nodes,
      { parent: node.props.id, slot },
      target,
      change,
    );
    if (next !== nodes) {
      props = { ...props, [slot]: next };
    }
  }
  return props === node.props ? node : { ...node, props };
}

/**
 * `nodes`, the nodes of the zone `here`, with `change` applied to the nodes of `target`. The nodes outside the path to
 * `target` stay the same objects.
 */
function updateZone(
  nodes: LayoutNode[],
  here: Zone,
  target: Zone,
  change: (nodes: LayoutNode[]) => LayoutNode[],
): LayoutNode[] {
  if (sameZone(here, target)) {
    return change(nodes);
  }
  const next = nodes.map((node) => updateSlots(node, target, change));
  return next.some((node, index) => node !== nodes[index]) ? next : nodes;
}

function update(
  data: LayoutData,
  target: Zone,
  change: (nodes: LayoutNode[]) => LayoutNode[],
): LayoutData {
  return {
    ...data,
    content: updateZone(data.content, ROOT_ZONE, target, change),
  };
}

/** `data` with `node` at `index` of `zone`. */
export function insert(
  data: LayoutData,
  zone: Zone,
  index: number,
  node: LayoutNode,
): LayoutData {
  checkZone(data, zone);
  return update(data, zone, (nodes) => [
    ...nodes.slice(0, index),
    node,
    ...nodes.slice(index),
  ]);
}

/** `data` without the node `id` and its children. */
export function remove(data: LayoutData, id: string): LayoutData {
  const { zone } = locate(data, id);
  return update(data, zone, (nodes) =>
    nodes.filter((node) => node.props.id !== id),
  );
}

/**
 * `data` with the node `id` at `index` of `zone`. `index` counts the nodes of the zone before the move, so in its own
 * zone the node lands before the node that holds `index` now. Throws when `zone` is in the node itself.
 */
export function move(
  data: LayoutData,
  id: string,
  zone: Zone,
  index: number,
): LayoutData {
  const from = locate(data, id);
  checkZone(data, zone);
  for (const inside of walk([from.node], from.zone)) {
    if (inside.node.props.id === zone.parent) {
      throw new Error(`the node ${id} cannot move inside itself`);
    }
  }
  const at =
    sameZone(from.zone, zone) && from.index < index ? index - 1 : index;
  return insert(remove(data, id), zone, at, from.node);
}

/** `data` with `props` over the props of the node `id`, which keeps its id. */
export function setProps(
  data: LayoutData,
  id: string,
  props: JsonObject,
): LayoutData {
  const { zone } = locate(data, id);
  return update(data, zone, (nodes) =>
    nodes.map((node) =>
      node.props.id === id
        ? { ...node, props: { ...node.props, ...props, id } }
        : node,
    ),
  );
}
