import { Input } from "ui-components";

import type { ReactElement } from "react";
import type { Json } from "sclang-rpc";

/** The control of a `text` field: an input, whose every change is a value. */
export function TextField({
  id,
  value,
  onChange,
}: {
  readonly id: string;
  readonly value: Json | undefined;
  readonly onChange: (value: string) => void;
}): ReactElement {
  return (
    <Input
      id={id}
      value={typeof value === "string" ? value : ""}
      onChange={(event) => {
        onChange(event.currentTarget.value);
      }}
    />
  );
}
