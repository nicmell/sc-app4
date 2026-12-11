import { Button, Knob, SelectionFrame } from "ui-components";

import type { ReactElement } from "react";

export const title = "Selection frame";

/** A frame that is not selected, and a selected one with its tag and a Delete button. */
export default function SelectionFrameDemo(): ReactElement {
  return (
    <>
      <SelectionFrame label="Knob">
        <Knob label="Pan" defaultValue={50} />
      </SelectionFrame>
      <SelectionFrame
        selected
        label="Knob"
        action={
          <Button size="xs" variant="secondary">
            Delete
          </Button>
        }
      >
        <Knob label="Cutoff" defaultValue={30} />
      </SelectionFrame>
    </>
  );
}
