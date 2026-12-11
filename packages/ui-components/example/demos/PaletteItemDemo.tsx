import { PaletteItem } from "ui-components";

import type { ReactElement } from "react";

export const title = "Palette item";

export default function PaletteItemDemo(): ReactElement {
  return (
    <div className="wide zone">
      <PaletteItem>Grid</PaletteItem>
      <PaletteItem>Section</PaletteItem>
      <PaletteItem>Knob</PaletteItem>
    </div>
  );
}
