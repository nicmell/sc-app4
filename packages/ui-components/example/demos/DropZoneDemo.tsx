import { DropZone, InsertionLine, PaletteItem } from "ui-components";

import type { ReactElement } from "react";

export const title = "Drop zone and insertion line";

/** An empty zone, and an active zone whose insertion line sits between its two items. */
export default function DropZoneDemo(): ReactElement {
  return (
    <>
      <DropZone className="wide" empty hint="Drop here" />
      <DropZone className="wide zone" active>
        <PaletteItem>Freq</PaletteItem>
        <PaletteItem>Pan</PaletteItem>
        <InsertionLine style={{ left: 2, right: 2, top: 39, height: 2 }} />
      </DropZone>
    </>
  );
}
