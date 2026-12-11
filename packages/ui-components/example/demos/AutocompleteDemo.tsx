import { useState } from "react";
import { Autocomplete } from "ui-components";

import type { ReactElement } from "react";

export const title = "Autocomplete";

const VARIABLES = [
  { value: "cutoff", detail: "Float 800.0" },
  { value: "freq", detail: "Bus Bus(control, 0, 1, localhost)" },
  { value: "gate", detail: "Integer 1" },
  { value: "pan", detail: "Float 0.0" },
];

/** A name of a variable: a suggestion of the list, or any other text. */
export default function AutocompleteDemo(): ReactElement {
  const [name, setName] = useState("freq");
  return (
    <div className="wide">
      <Autocomplete
        aria-label="Variable"
        value={name}
        onValueChange={setName}
        suggestions={VARIABLES}
        empty="No variable matches"
      />
    </div>
  );
}
