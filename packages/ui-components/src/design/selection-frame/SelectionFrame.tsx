import { cn } from "../../lib/utilities.ts";

import type { ComponentProps, ReactElement, ReactNode, Ref } from "react";

export interface SelectionFrameProps extends Omit<
  ComponentProps<"div">,
  "ref"
> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  /** Whether the frame is selected: it then shows its outline, its tag and its action. */
  readonly selected?: boolean | undefined;
  /** The text of the tag, such as the name of the element in the frame. */
  readonly label: ReactNode;
  /** What the tag offers for the element in the frame, such as a Delete button. */
  readonly action?: ReactNode;
}

/** A frame around an element of an editor: an outline, and a tag with a label and an action, while it is selected. */
export function SelectionFrame({
  ref,
  selected = false,
  label,
  action,
  className,
  children,
  ...props
}: SelectionFrameProps): ReactElement {
  return (
    <div
      ref={ref}
      data-slot="selection-frame"
      data-selected={selected ? "true" : undefined}
      className={cn(
        "relative rounded-md p-1 outline-offset-1 data-selected:outline-2 data-selected:outline-primary",
        className,
      )}
      {...props}
    >
      {children}
      {selected ? (
        <div
          data-slot="selection-frame-tag"
          className="absolute top-0 right-0 z-20 flex max-w-full items-center gap-1 rounded-bl-md bg-primary py-0.5 pr-0.5 pl-1.5 text-xs text-primary-foreground"
        >
          <span className="truncate">{label}</span>
          {action}
        </div>
      ) : null}
    </div>
  );
}
