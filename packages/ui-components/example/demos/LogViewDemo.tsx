import { useState } from "react";
import { Button, LogView } from "ui-components";

import type { ReactElement } from "react";

export const title = "Log view";

/** A log that grows by a line at each press of Add, and empties with its Clear button. */
export default function LogViewDemo(): ReactElement {
  const [lines, setLines] = useState(["-> a Synth", "-> 3"]);
  return (
    <div className="stack">
      <Button
        className="add"
        variant="outline"
        size="xs"
        onClick={() => {
          setLines((current) => [
            ...current,
            `-> ${String(current.length + 1)}`,
          ]);
        }}
      >
        Add
      </Button>
      <LogView
        className="log"
        text={lines.join("\n")}
        onClear={() => {
          setLines([]);
        }}
      />
    </div>
  );
}
