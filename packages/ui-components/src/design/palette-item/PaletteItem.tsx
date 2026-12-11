import { cn } from "../../lib/utilities.ts";

import type { ComponentProps, ReactElement, Ref } from "react";

export interface PaletteItemProps extends Omit<ComponentProps<"div">, "ref"> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
}

/** An item of a palette: a card with the name of what a drag of it adds. */
export function PaletteItem({
  ref,
  className,
  ...props
}: PaletteItemProps): ReactElement {
  return (
    <div
      ref={ref}
      data-slot="palette-item"
      className={cn(
        "flex h-8 cursor-grab touch-none items-center rounded-md border bg-card px-2.5 text-sm text-card-foreground shadow-xs select-none hover:bg-muted active:cursor-grabbing",
        className,
      )}
      {...props}
    />
  );
}
