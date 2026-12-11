import Flex from "./Flex.tsx";
import Grid from "./Grid.tsx";
import Section from "./Section.tsx";

import type { ElementType } from "../LayoutView.tsx";

/** The elements of the app by their types, the containers of the layout. */
export const ELEMENTS: Readonly<
  Record<"Grid" | "Flex" | "Section", ElementType>
> = {
  Grid: {
    kind: "element",
    title: "Grid",
    fields: {
      numColumns: {
        type: "number",
        label: "Columns",
        min: 1,
        max: 12,
        step: 1,
      },
      gap: { type: "number", label: "Gap", min: 0, step: 1 },
    },
    defaultProps: { numColumns: 2, gap: 8, items: [] },
    component: Grid,
  },
  Flex: {
    kind: "element",
    title: "Flex",
    fields: {
      direction: {
        type: "radio",
        label: "Direction",
        options: [
          { label: "Row", value: "row" },
          { label: "Column", value: "column" },
        ],
      },
      gap: { type: "number", label: "Gap", min: 0, step: 1 },
    },
    defaultProps: { direction: "row", gap: 8, items: [] },
    component: Flex,
  },
  Section: {
    kind: "element",
    title: "Section",
    fields: { title: { type: "text", label: "Title" } },
    defaultProps: { title: "Section", items: [] },
    component: Section,
  },
};
