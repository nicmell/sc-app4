import { cn } from "../../lib/utilities.ts";

import type { ComponentProps, ReactElement, Ref } from "react";

export interface InsertionLineProps extends Omit<ComponentProps<"div">, "ref"> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
}

/** The line that shows where a drop lands, inside a `DropZone`. The page places it with `style`: its position and size. */
export function InsertionLine({
  ref,
  className,
  ...props
}: InsertionLineProps): ReactElement {
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-slot="insertion-line"
      className={cn(
        "pointer-events-none absolute z-10 rounded-full bg-primary",
        className,
      )}
      {...props}
    />
  );
}
