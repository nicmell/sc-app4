import { Slot } from "../LayoutView.tsx";

import type { CSSProperties, ReactElement } from "react";
import type { Json, JsonObject } from "sclang-rpc";

/** `value` as a whole number from 1 to 12, or 1. */
function count(value: Json | undefined): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(Math.max(Math.round(value), 1), 12)
    : 1;
}

/** The place of a child: `spanCol` columns and `spanRow` rows. */
function span(layout: JsonObject): CSSProperties {
  return {
    gridColumn: `span ${count(layout["spanCol"])}`,
    gridRow: `span ${count(layout["spanRow"])}`,
  };
}

/** A grid of `numColumns` columns of one width, `gap` pixels apart. */
export default function Grid({
  numColumns,
  gap,
}: {
  readonly numColumns?: Json;
  readonly gap?: Json;
}): ReactElement {
  return (
    <Slot
      name="items"
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${count(numColumns)}, minmax(0, 1fr))`,
        gap: typeof gap === "number" ? gap : 0,
      }}
      itemStyle={span}
    />
  );
}
