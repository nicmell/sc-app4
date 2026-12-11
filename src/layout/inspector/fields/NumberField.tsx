import { useState } from "react";
import { Input } from "ui-components";

import type { ReactElement } from "react";
import type { Json } from "sclang-rpc";
import type { WidgetField } from "sclang-rpc-cli/plugin";

type NumberSpec = Extract<WidgetField, { type: "number" }>;

function shown(value: Json | undefined): string {
  return typeof value === "number" ? String(value) : "";
}

/**
 * The value of `text` in `field`: a number within the bounds of the field, or null for an empty optional field.
 * Undefined for a text that gives no value: empty in a field that is not optional, or not a number.
 */
function valueOf(
  text: string,
  badInput: boolean,
  field: NumberSpec,
): number | null | undefined {
  if (badInput) {
    return undefined;
  }
  if (text.trim() === "") {
    return field.optional === true ? null : undefined;
  }
  let number = Number(text);
  if (!Number.isFinite(number)) {
    return undefined;
  }
  if (field.min !== undefined) {
    number = Math.max(number, field.min);
  }
  if (field.max !== undefined) {
    number = Math.min(number, field.max);
  }
  return number;
}

/**
 * The control of a `number` field: an input that gives each text with a value. A text without one keeps the last
 * value, which the input shows again when it loses the focus.
 */
export function NumberField({
  id,
  field,
  value,
  onChange,
}: {
  readonly id: string;
  readonly field: NumberSpec;
  readonly value: Json | undefined;
  readonly onChange: (value: number | null) => void;
}): ReactElement {
  const [text, setText] = useState(() => shown(value));
  return (
    <Input
      id={id}
      type="number"
      min={field.min}
      max={field.max}
      step={field.step ?? "any"}
      value={text}
      onChange={(event) => {
        const input = event.currentTarget;
        setText(input.value);
        const next = valueOf(input.value, input.validity.badInput, field);
        if (next !== undefined) {
          onChange(next);
        }
      }}
      onBlur={() => {
        setText(shown(value));
      }}
    />
  );
}
