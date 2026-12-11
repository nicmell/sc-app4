import { cn } from "../../lib/utilities.ts";

import type { ComponentProps, ReactElement, ReactNode, Ref } from "react";

export interface DropZoneProps extends Omit<ComponentProps<"div">, "ref"> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  /** Whether a drag would drop here now. */
  readonly active?: boolean | undefined;
  /** Whether the zone holds nothing: it then shows `hint`. */
  readonly empty?: boolean | undefined;
  /** The text of an empty zone, such as "Drop here". */
  readonly hint?: ReactNode;
}

/** A place that takes drops, with a dashed border. An `InsertionLine` inside it shows where a drop lands. */
export function DropZone({
  ref,
  active = false,
  empty = false,
  hint,
  className,
  children,
  ...props
}: DropZoneProps): ReactElement {
  return (
    <div
      ref={ref}
      data-slot="drop-zone"
      data-active={active ? "true" : undefined}
      data-empty={empty ? "true" : undefined}
      className={cn(
        "relative rounded-md border border-dashed border-border p-1 transition-colors data-active:border-primary data-active:bg-primary/5 data-empty:min-h-12",
        className,
      )}
      {...props}
    >
      {children}
      {empty ? (
        <span
          data-slot="drop-zone-hint"
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-muted-foreground"
        >
          {hint}
        </span>
      ) : null}
    </div>
  );
}
