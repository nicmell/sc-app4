import { Slot } from "../LayoutView.tsx";

import type { CSSProperties, ReactElement } from "react";
import type { Json, JsonObject } from "sclang-rpc";

/** The place of a child: with `grow` true, an equal share of the space that is left. */
function grow(layout: JsonObject): CSSProperties {
  return layout["grow"] === true ? { flex: "1 1 0" } : {};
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
