import { ToggleGroup, ToggleGroupItem } from "ui-components";

import type { ReactElement } from "react";

export const title = "Toggle group";

export default function ToggleGroupDemo(): ReactElement {
  return (
    <>
      <ToggleGroup
        aria-label="Rate"
        variant="outline"
        size="sm"
        defaultValue={["audio"]}
      >
        <ToggleGroupItem value="audio">Audio</ToggleGroupItem>
        <ToggleGroupItem value="control">Control</ToggleGroupItem>
      </ToggleGroup>
      <ToggleGroup
        aria-label="Style"
        variant="outline"
        size="sm"
        defaultValue={["tracks"]}
      >
        <ToggleGroupItem value="tracks">Tracks</ToggleGroupItem>
        <ToggleGroupItem value="overlay">Overlay</ToggleGroupItem>
        <ToggleGroupItem value="xy">X/Y</ToggleGroupItem>
      </ToggleGroup>
      <ToggleGroup
        aria-label="Disabled"
        variant="outline"
        size="sm"
        defaultValue={["on"]}
        disabled
      >
        <ToggleGroupItem value="on">On</ToggleGroupItem>
        <ToggleGroupItem value="off">Off</ToggleGroupItem>
      </ToggleGroup>
    </>
  );
}
