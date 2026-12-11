/** How a zone places its nodes: in a row, in a column, or in the rows of a grid. */
export type Flow = "row" | "column" | "grid";

/** The edges of the box of a node, in px, as a `DOMRect` gives them. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** A point of the page, in px. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Whether the node of `box` comes before `pointer` in a zone of `flow`. */
function before(box: Box, pointer: Point, flow: Flow): boolean {
  const centerX = (box.left + box.right) / 2;
  const centerY = (box.top + box.bottom) / 2;
  switch (flow) {
    case "row": {
      return centerX < pointer.x;
    }
    case "column": {
      return centerY < pointer.y;
    }
    case "grid": {
      return (
        box.bottom <= pointer.y || (box.top <= pointer.y && centerX < pointer.x)
      );
    }
  }
}

/** The index of a node dropped at `pointer` in a zone of `flow`, whose nodes have the boxes `boxes`, in their order. */
export function insertionIndex(
  boxes: readonly Box[],
  pointer: Point,
  flow: Flow,
): number {
  return boxes.filter((box) => before(box, pointer, flow)).length;
}
