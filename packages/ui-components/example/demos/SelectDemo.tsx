import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "ui-components";

import type { ReactElement } from "react";

export const title = "Select";

const WARPS = [
  { label: "Linear", value: "lin" },
  { label: "Exponential", value: "exp" },
  { label: "Amplitude", value: "amp" },
];

export default function SelectDemo(): ReactElement {
  return (
    <Select items={WARPS} defaultValue="exp">
      <SelectTrigger aria-label="Warp" className="wide">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {WARPS.map((warp) => (
          <SelectItem key={warp.value} value={warp.value}>
            {warp.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
