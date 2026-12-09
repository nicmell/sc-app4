import { RockerSwitch as AudioRockerSwitch } from "../../components/audio-ui/rocker-switch.tsx";
import { ControlField } from "../control-field/ControlField.tsx";

import type { FieldProps } from "../control-field/ControlField.tsx";
import type { ComponentProps, ReactElement } from "react";

/** The props of the audio/ui rocker switch, with `label` in place of its name and `className` on its field. */
export type RockerSwitchProps = Omit<
  ComponentProps<typeof AudioRockerSwitch>,
  "aria-label" | "aria-labelledby" | "className"
> &
  FieldProps;

/** The rocker switch of audio/ui, with its label under it. */
export function RockerSwitch({
  label,
  className,
  ...props
}: RockerSwitchProps): ReactElement {
  return (
    <ControlField label={label} slot="rocker-switch" className={className}>
      <AudioRockerSwitch aria-label={label} {...props} />
    </ControlField>
  );
}
