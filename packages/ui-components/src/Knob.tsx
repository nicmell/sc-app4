import { Knob as AudioKnob } from "./components/audio-ui/knob.tsx";
import { ControlField } from "./ControlField.tsx";

import type { FieldProps } from "./ControlField.tsx";
import type { ComponentProps, ReactElement } from "react";

/** The props of the audio/ui knob, with `label` in place of its name and `className` on its field. */
export type KnobProps = Omit<
  ComponentProps<typeof AudioKnob>,
  "aria-label" | "aria-labelledby" | "className"
> &
  FieldProps;

/** The knob of audio/ui, turned by a vertical drag, with its label under it. */
export function Knob({
  label,
  className,
  dragMode = "vertical",
  ...props
}: KnobProps): ReactElement {
  return (
    <ControlField label={label} slot="knob" className={className}>
      {/* The adapter of the knob gives its input aria-label, and not aria-labelledby. */}
      <AudioKnob aria-label={label} dragMode={dragMode} {...props} />
    </ControlField>
  );
}
