import { Slot } from "../LayoutView.tsx";

import type { ReactElement } from "react";
import type { Json } from "sclang-rpc";

/** A column under a title. */
export default function Section({
  title,
}: {
  readonly title?: Json;
}): ReactElement {
  return (
    <section className="layout-section">
      {typeof title === "string" && title !== "" ? (
        <h3 className="layout-section-title">{title}</h3>
      ) : null}
      <Slot name="items" />
    </section>
  );
}
