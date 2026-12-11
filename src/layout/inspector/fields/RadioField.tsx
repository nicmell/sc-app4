import { ToggleGroup, ToggleGroupItem } from "ui-components";

import type { ReactElement } from "react";
import type { Json } from "sclang-rpc";
import type { Option } from "sclang-rpc-cli/plugin";

/**
 * The control of a `radio` field: a toggle group of the labels of `options`, which gives the value of the pressed one.
 * A press on the pressed item keeps the value.
 */
export function RadioField({
  labelId,
  options,
  value,
  onChange,
}: {
  /** The id of the label of the field, which names the group. */
  readonly labelId: string;
  readonly options: readonly Option[];
  readonly value: Json | undefined;
  readonly onChange: (value: Option["value"]) => void;
}): ReactElement {
  const index = options.findIndex((option) => option.value === value);
  return (
    <ToggleGroup
      aria-labelledby={labelId}
      variant="outline"
      size="sm"
      value={index === -1 ? [] : [String(index)]}
      onValueChange={(values: unknown[]) => {
        const [next] = values;
        const option =
          typeof next === "string" ? options[Number(next)] : undefined;
        if (option) {
          onChange(option.value);
        }
      }}
    >
      {options.map((option, position) => (
        <ToggleGroupItem key={option.label} value={String(position)}>
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
