import { Led } from "./components/audio-ui/led.tsx";
import { cn } from "./lib/utilities.ts";

import type { ReactElement, ReactNode } from "react";

/** The light of a status bar: lit, blinking while it waits, or in the destructive tone on an error. */
export type StatusLight = "on" | "waiting" | "error";

export interface StatusBarProps {
  readonly light: StatusLight;
  /** The text of the status. */
  readonly children: ReactNode;
  /** The classes of the bar. */
  readonly className?: string | undefined;
}

/** A bar with an LED and the text of a status, which screen readers read at each change. */
export function StatusBar({
  light,
  children,
  className,
}: StatusBarProps): ReactElement {
  return (
    // rslint-disable-next-line jsx-a11y/prefer-tag-over-role -- <output> holds the result of a calculation, not a status.
    <div
      role="status"
      data-slot="status-bar"
      className={cn(
        "flex min-w-0 items-center gap-2 px-3 py-1 text-xs text-muted-foreground",
        className,
      )}
    >
      {/* The text says the state, so the LED stays out of the accessibility tree. */}
      <Led
        aria-hidden="true"
        label="Status"
        on
        blink={light === "waiting"}
        tone={light === "error" ? "destructive" : "primary"}
        size="sm"
      />
      <span data-slot="status-bar-text" className="truncate">
        {children}
      </span>
    </div>
  );
}
