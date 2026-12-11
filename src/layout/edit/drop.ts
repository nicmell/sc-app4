import { isJsonObject, isRecord } from "sclang-rpc";

import { insert, move } from "../model.ts";

import type { LayoutData, LayoutNode, Zone } from "../model.ts";
import type { JsonObject } from "sclang-rpc";

/** What a drag carries: a type of the palette, or a node of the layout. `title` names it on the drag overlay. */
export type DragData =
  | {
      readonly kind: "palette";
      readonly type: string;
      readonly title: string;
      readonly defaultProps: JsonObject;
    }
  | { readonly kind: "node"; readonly id: string; readonly title: string };

/** Whether `value`, the data of a draggable, is a `DragData`. */
export function isDragData(value: unknown): value is DragData {
  if (!isRecord(value) || typeof value["title"] !== "string") {
    return false;
  }
  return value["kind"] === "palette"
    ? typeof value["type"] === "string" && isJsonObject(value["defaultProps"])
    : value["kind"] === "node" && typeof value["id"] === "string";
}

/** The end of a drag. */
export interface Drop {
  /** The new node that the drag adds, or the id of the node that it moves. */
  readonly source: { readonly add: LayoutNode } | { readonly move: string };
  /** The zone under the pointer and the index there, or null outside every zone. */
  readonly target: { readonly zone: Zone; readonly index: number } | null;
  /** Whether the user canceled the drag, such as with Escape. */
  readonly canceled: boolean;
}

/** `data` after `drop`, or `data` itself after a canceled drag or a drop outside every zone. */
export function applyDrop(data: LayoutData, drop: Drop): LayoutData {
  const { source, target, canceled } = drop;
  if (canceled || target === null) {
    return data;
  }
  return "add" in source
    ? insert(data, target.zone, target.index, source.add)
    : move(data, source.move, target.zone, target.index);
}
