import { cn } from "../../lib/utilities.ts";

import type { ReactElement, ReactNode } from "react";

/** The props that every control of the library adds to those of its audio/ui component. */
export interface FieldProps {
  /** The name printed under the control, and its name for screen readers. */
  readonly label: string;
  /** The classes of the field, the element that holds the control and its label. */
  readonly className?: string | undefined;
}

interface ControlFieldProps extends FieldProps {
  /** The `data-slot` prefix of the field and of its label. */
  readonly slot: string;
  /** The control, named with `aria-label`. */
  readonly children: ReactNode;
}

/** A control with its label printed under it, in small tracked capitals. */
export function ControlField({
  label,
  slot,
  className,
  children,
}: ControlFieldProps): ReactElement {
  return (
    <div
      className={cn("flex flex-col items-center gap-2", className)}
      data-slot={`${slot}-field`}
    >
      {children}
      {/* The control carries the same name, so a screen reader reads it once. */}
      <span
        aria-hidden="true"
        className="text-center text-xs font-medium tracking-wide text-muted-foreground uppercase"
        data-slot={`${slot}-label`}
      >
        {label}
      </span>
    </div>
  );
}
