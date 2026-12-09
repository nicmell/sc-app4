import { Fader as AudioFader } from "./components/audio-ui/fader.tsx";
import { ControlField } from "./ControlField.tsx";
import { cn } from "./lib/utilities.ts";

import type { FieldProps } from "./ControlField.tsx";
import type { ComponentProps, ReactElement } from "react";

/** The props of the audio/ui fader, with `label` in place of its name and `className` on its field. */
export type FaderProps = Omit<
  ComponentProps<typeof AudioFader>,
  "aria-label" | "aria-labelledby" | "className"
> &
  FieldProps;

/**
 * The fader of audio/ui, with its label under it. A horizontal fader takes the width of its field, and leaves room
 * for its readout, which shows above the thumb, centered on it, at either end of the travel.
 */
export function Fader({
  label,
  className,
  orientation = "vertical",
  ...props
}: FaderProps): ReactElement {
  return (
    <ControlField
      label={label}
      slot="fader"
      className={cn(
        orientation === "horizontal" && "items-stretch px-7 pt-7",
        className,
      )}
    >
      {/* The adapter of the fader gives its input aria-label, and not aria-labelledby. */}
      <AudioFader aria-label={label} orientation={orientation} {...props} />
    </ControlField>
  );
}
