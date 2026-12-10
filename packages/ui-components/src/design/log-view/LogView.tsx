import { ScrollArea } from "@base-ui/react/scroll-area";
import { BroomIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { Button } from "../../components/ui/button.tsx";
import { ScrollBar } from "../../components/ui/scroll-area.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/ui/tooltip.tsx";
import { cn } from "../../lib/utilities.ts";

import type { ReactElement } from "react";

export interface LogViewProps {
  /** The text of the log, which grows at its end. */
  readonly text: string;
  /** Empties the log: with it, a Clear button shows at the top right. */
  readonly onClear?: (() => void) | undefined;
  /** The classes of the view, such as its height. */
  readonly className?: string | undefined;
}

/** Text in the mono font, in a scroll area that follows new text unless the user scrolled up. */
export function LogView({
  text,
  onClear,
  className,
}: LogViewProps): ReactElement {
  const viewport = useRef<HTMLDivElement>(null);
  /** Whether the view shows the end of the text, which new text and a resize keep in view. */
  const atEnd = useRef(true);
  const lastTop = useRef(0);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }
    // A text that fits, such as the empty text after a Clear, fires no scroll event.
    if (element.scrollHeight <= element.clientHeight) {
      atEnd.current = true;
    }
    if (atEnd.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [text]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }
    // A resize, such as the drag of a split, moves no scroll position.
    const keep = new ResizeObserver(() => {
      if (atEnd.current) {
        element.scrollTop = element.scrollHeight;
      }
    });
    keep.observe(element);
    return () => {
      keep.disconnect();
    };
  }, []);

  return (
    <ScrollArea.Root
      data-slot="log-view"
      className={cn("relative min-h-0 overflow-hidden", className)}
    >
      <ScrollArea.Viewport
        ref={viewport}
        data-slot="log-view-viewport"
        className="size-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onScroll={(event) => {
          const element = event.currentTarget;
          // The event comes a frame later, after a resize can move the end, so only a scroll up leaves the end.
          if (
            element.scrollHeight - element.scrollTop - element.clientHeight <
            4
          ) {
            atEnd.current = true;
          } else if (element.scrollTop < lastTop.current) {
            atEnd.current = false;
          }
          lastTop.current = element.scrollTop;
        }}
      >
        <pre
          className={cn(
            "m-0 px-3 py-1.5 font-mono text-xs/[1.45] wrap-anywhere whitespace-pre-wrap",
            onClear !== undefined && "pr-10",
          )}
        >
          {text}
        </pre>
      </ScrollArea.Viewport>
      <ScrollBar />
      {onClear === undefined ? null : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Clear"
                className="absolute top-1 right-3"
                onClick={onClear}
              />
            }
          >
            <BroomIcon />
          </TooltipTrigger>
          <TooltipContent>Clear</TooltipContent>
        </Tooltip>
      )}
    </ScrollArea.Root>
  );
}
