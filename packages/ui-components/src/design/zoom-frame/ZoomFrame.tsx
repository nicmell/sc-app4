import { useCallback, useEffect, useRef } from "react";

import { cn } from "../../lib/utilities.ts";

import type {
  KeyboardEvent,
  PointerEvent,
  ReactElement,
  ReactNode,
  Ref,
} from "react";

/** One axis of a `ZoomFrame`: how far it is zoomed in, on an exponential scale from `min` to `max`. */
export interface ZoomAxis {
  /** The name of the bar of the axis, for screen readers. */
  readonly label: string;
  /** The zoom now: 2 shows half as much as 1. */
  readonly zoom: number;
  readonly min: number;
  readonly max: number;
  /** The zoom that the `0` key and a double click on the bar go back to. */
  readonly defaultZoom: number;
  /** Asks for a zoom between `min` and `max`. */
  readonly onZoomChange: (zoom: number) => void;
}

export interface ZoomFrameProps {
  /** Time, with its bar along the bottom edge. It zooms from the left edge of the view. */
  readonly x: ZoomAxis;
  /** The levels, with their bar along the right edge. They zoom around the middle of the view. */
  readonly y: ZoomAxis;
  /** The classes of the frame, such as its height. */
  readonly className?: string | undefined;
  /** What the view shows, such as a canvas that fills it. */
  readonly children: ReactNode;
}

interface Axes {
  x: ZoomAxis;
  y: ZoomAxis;
}

/** The values of the range input of a bar, from `min` to `max`: the steps of the increments of a screen reader. */
const STEPS = 20;

/** The zoom of the `+` key, as in ui-sdk's viewport; `-` divides by it, and a Page key zooms 4 times as far. */
const KEY_ZOOM = 1.25;
const WHEEL_RATE = 0.01;
const WHEEL_LIMIT = 50;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Where the zoom of `axis` sits, from 0 at `min` to 1 at `max`. */
function positionOf({ zoom, min, max }: ZoomAxis): number {
  return max > min
    ? clamp(Math.log(zoom / min) / Math.log(max / min), 0, 1)
    : 0;
}

/** The zoom of `axis` at `position`, from 0 at `min` to 1 at `max`. */
function zoomAt({ min, max }: ZoomAxis, position: number): number {
  return min * (max / min) ** clamp(position, 0, 1);
}

const zoomIn = (axis: ZoomAxis) => axis.zoom * KEY_ZOOM;
const zoomOut = (axis: ZoomAxis) => axis.zoom / KEY_ZOOM;

/** The zoom that each key of a focused bar asks for, in place of the steps of its range input. */
const KEYS = new Map<string, (axis: ZoomAxis) => number>([
  ["+", zoomIn],
  ["=", zoomIn],
  ["ArrowUp", zoomIn],
  ["ArrowRight", zoomIn],
  ["-", zoomOut],
  ["_", zoomOut],
  ["ArrowDown", zoomOut],
  ["ArrowLeft", zoomOut],
  ["PageUp", (axis) => axis.zoom * KEY_ZOOM ** 4],
  ["PageDown", (axis) => axis.zoom / KEY_ZOOM ** 4],
  ["Home", (axis) => axis.min],
  ["End", (axis) => axis.max],
  ["0", (axis) => axis.defaultZoom],
]);

/** The pixels of one unit of the delta of `event`, as in ui-sdk's viewport: a line is 16, a page is `element` high. */
function wheelUnit(event: WheelEvent, element: HTMLElement): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return 16;
  }
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return element.clientHeight;
  }
  return 1;
}

interface ZoomBarProps {
  readonly axis: ZoomAxis;
  readonly orientation: "horizontal" | "vertical";
  readonly zoom: (next: (axis: ZoomAxis) => number) => void;
  readonly ref?: Ref<HTMLDivElement>;
}

/** The bar of an axis: its thumb shrinks as the axis zooms in, and a range input inside takes focus and keys. */
function ZoomBar({ axis, orientation, zoom, ref }: ZoomBarProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const horizontal = orientation === "horizontal";
  const share = `${(1 - positionOf(axis)) * 100}%`;
  /** Zooms so that the end of the thumb follows the pointer. */
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const length = horizontal ? box.width : box.height;
    if (length <= 0) {
      return;
    }
    const reach = horizontal
      ? event.clientX - box.left
      : 2 * Math.abs(event.clientY - (box.top + box.height / 2));
    zoom((current) => zoomAt(current, 1 - reach / length));
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    const next = KEYS.get(event.key);
    if (next && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      zoom(next);
    }
  };
  return (
    <div
      ref={ref}
      data-slot="zoom-bar"
      data-orientation={orientation}
      className={cn(
        "group/zoom-bar relative touch-none bg-muted select-none has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
        horizontal
          ? "h-2 cursor-ew-resize border-t"
          : "w-2 cursor-ns-resize border-l",
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        // Keeps the press from selecting text, and focuses the input instead.
        event.preventDefault();
        input.current?.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        follow(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          follow(event);
        }
      }}
      onDoubleClick={() => {
        zoom((current) => current.defaultZoom);
      }}
    >
      <div
        data-slot="zoom-thumb"
        className={cn(
          "pointer-events-none absolute bg-foreground/25 group-hover/zoom-bar:bg-foreground/40",
          horizontal
            ? "inset-y-0 left-0 min-w-2"
            : "inset-x-0 top-1/2 min-h-2 -translate-y-1/2",
        )}
        style={horizontal ? { width: share } : { height: share }}
      />
      <input
        ref={input}
        type="range"
        className="sr-only"
        aria-label={axis.label}
        aria-orientation={orientation}
        aria-valuetext={`${String(Number(axis.zoom.toPrecision(2)))}×`}
        min={0}
        max={STEPS}
        step={1}
        value={Math.round(positionOf(axis) * STEPS)}
        onChange={(event) => {
          const position = Number(event.target.value) / STEPS;
          zoom((current) => zoomAt(current, position));
        }}
        onKeyDown={keys}
      />
    </div>
  );
}

/**
 * A view with a bar for time along its bottom edge and a bar for the levels along its right edge, which zoom as on the
 * waveform of audio/ui. `mod` or Ctrl with the wheel, which is also how Chromium and WebKit send a trackpad pinch,
 * zooms the levels over their bar and time anywhere else. A plain wheel stays with the page. A drag along a bar zooms
 * its axis, and so do the keys of a focused bar: the arrows, `+` and `-`, the Page keys, Home and End to the ends, and
 * `0` back to its start.
 */
export function ZoomFrame({
  x,
  y,
  className,
  children,
}: ZoomFrameProps): ReactElement {
  const frame = useRef<HTMLDivElement>(null);
  const levels = useRef<HTMLDivElement>(null);
  /** The axes of the last render, and the zooms asked for since then, so that the events of one frame add up. */
  const axes = useRef<Axes>({ x, y });
  useEffect(() => {
    axes.current = { x, y };
  });
  /** Asks the axis `name` for the zoom that `next` gives from its zoom now, inside its range. */
  const ask = useCallback(
    (name: keyof Axes, next: (axis: ZoomAxis) => number) => {
      const axis = axes.current[name];
      const zoom = clamp(next(axis), axis.min, axis.max);
      if (!Number.isFinite(zoom) || zoom === axis.zoom) {
        return;
      }
      const moved = { ...axis, zoom };
      axes.current =
        name === "x"
          ? { ...axes.current, x: moved }
          : { ...axes.current, y: moved };
      axis.onZoomChange(zoom);
    },
    [],
  );
  useEffect(() => {
    const element = frame.current;
    if (!element) {
      return;
    }
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const delta = clamp(
        event.deltaY * wheelUnit(event, element),
        -WHEEL_LIMIT,
        WHEEL_LIMIT,
      );
      const overLevels =
        event.target instanceof Node &&
        levels.current?.contains(event.target) === true;
      ask(
        overLevels ? "y" : "x",
        (axis) => axis.zoom * Math.exp(-delta * WHEEL_RATE),
      );
    };
    // React adds onWheel as a passive listener, where preventDefault does nothing.
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", wheel);
    };
  }, [ask]);
  return (
    <div
      ref={frame}
      data-slot="zoom-frame"
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)_auto] overflow-hidden rounded-md bg-muted",
        className,
      )}
    >
      <div data-slot="zoom-frame-view" className="relative min-h-0 min-w-0">
        {children}
      </div>
      <ZoomBar
        ref={levels}
        axis={y}
        orientation="vertical"
        zoom={(next) => {
          ask("y", next);
        }}
      />
      <ZoomBar
        axis={x}
        orientation="horizontal"
        zoom={(next) => {
          ask("x", next);
        }}
      />
    </div>
  );
}
