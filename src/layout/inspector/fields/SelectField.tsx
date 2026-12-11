import { useMemo } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "ui-components";

import type { ReactElement } from "react";
import type { Json } from "sclang-rpc";
import type { Option } from "sclang-rpc-cli/plugin";

/** The control of a `select` field: a select of the labels of `options`, which gives the value of the chosen one. */
export function SelectField({
  id,
  options,
  value,
  onChange,
}: {
  readonly id: string;
  readonly options: readonly Option[];
  readonly value: Json | undefined;
  readonly onChange: (value: Option["value"]) => void;
}): ReactElement {
  const items = useMemo(
    () =>
      options.map((option, index) => ({ label: option.label, value: index })),
    [options],
  );
  const index = options.findIndex((option) => option.value === value);
  return (
    <Select
      items={items}
      value={index === -1 ? null : index}
      onValueChange={(next) => {
        const option = next === null ? undefined : options[next];
        if (option) {
          onChange(option.value);
        }
      }}
    >
      <SelectTrigger id={id} size="sm" className="layout-select">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
