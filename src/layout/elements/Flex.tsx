import { Slot } from "../LayoutView.tsx";

import type { CSSProperties, ReactElement } from "react";
import type { Json, JsonObject } from "sclang-rpc";

/** The share of a child in the space that is left: `grow`. */
function grow(layout: JsonObject): CSSProperties {
  const value = layout["grow"];
  return { flexGrow: typeof value === "number" ? value : 0 };
}

/** A row or a column, by `direction`, whose children are `gap` pixels apart. */
export default function Flex({
  direction,
  gap,
}: {
  readonly direction?: Json;
  readonly gap?: Json;
}): ReactElement {
  return (
    <Slot
      name="items"
      style={{
        display: "flex",
        flexDirection: direction === "column" ? "column" : "row",
        gap: typeof gap === "number" ? gap : 0,
      }}
      itemStyle={grow}
    />
  );
}
