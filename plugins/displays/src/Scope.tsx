import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { useSclang, useSclangReady } from "sclang-rpc/react";
import {
  Alert,
  AlertDescription,
  ParameterField,
  ToggleGroup,
  ToggleGroupItem,
  ZoomFrame,
} from "ui-components";

import { oncePerFrame } from "./once-per-frame.ts";
import {
  ScopePages,
  isScopeRate,
  scopeInfo,
  scopeParams,
} from "./scope-api.ts";
import styles from "./Scope.module.css";
import {
  columnRanges,
  DEFAULT_BUFSIZE,
  MIN_CYCLE,
  STYLES,
  WAVE_COLORS,
  Y_ZOOM,
  zoomOf,
} from "./stethoscope.ts";

import type {
  ScopeInfo,
  ScopePage,
  ScopeParams,
  ScopeRate,
} from "./scope-api.ts";
import type { ReactElement } from "react";
import type { SclangService } from "sclang-rpc";

/**
 * The parameters of Server:scope, for the first call of scope, and the yZoom of the view at the start, like that of a
 * Stethoscope. A `numChannels` of null is nil: Server:scope chooses the channels.
 */
export interface ScopeProps {
  readonly numChannels?: number | null;
  readonly index?: number;
  readonly bufsize?: number;
  readonly zoom?: number;
  readonly rate?: ScopeRate;
  readonly yZoom?: number;
}

/** What the canvas draws: the last whole page, with the settings of the view. */
interface View {
  page?: ScopePage | undefined;
  style: number;
  yZoom: number;
  rate: ScopeRate;
  dirty: boolean;
}

/** Ends the scope `id` in sclang, as best effort. */
async function unscope(sclang: SclangService, id: string): Promise<void> {
  try {
    await sclang.call("displays.unscope", { scope: id });
  } catch {
    // A sclang that is gone ended its scopes with it.
  }
}

/** The device pixels of one CSS pixel, or 1 where the browser tells none. */
function pixelRatio(): number {
  return window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
}

/** The window of a Stethoscope: the scope of a bus, with the controls of the window. */
export default function Scope({
  numChannels: channels,
  index,
  bufsize,
  zoom,
  rate,
  yZoom: startYZoom,
}: ScopeProps): ReactElement {
  const numChannels = channels ?? undefined;
  const sclang = useSclang();
  const ready = useSclangReady();
  /** The settings that sclang kept, or undefined while the widget has no scope. */
  const [info, setInfo] = useState<ScopeInfo>();
  /** The error of the last call of scope. */
  const [error, setError] = useState<string>();
  const [style, setStyle] = useState(0);
  const [yZoom, setYZoom] = useState(startYZoom ?? 1);
  /**
   * The zoom of the bar of time: that of the scope when it opens, then that of each gesture, which sclang rounds to
   * whole frames.
   */
  const [timeZoom, setTimeZoom] = useState<number>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ style: 0, yZoom: 1, rate: "audio", dirty: true });

  useEffect(() => {
    if (!ready) {
      return;
    }
    let alive = true;
    let id: string | undefined;
    const shown = view.current;
    const pages = new ScopePages((page) => {
      if (page.scope !== id) {
        return;
      }
      shown.page = page;
      shown.dirty = true;
    });
    const offPages = sclang.onOsc("/displays/scope", (args) => {
      pages.push(args);
    });
    const open = async () => {
      try {
        const answer = await sclang.call(
          "displays.scope",
          scopeParams({ numChannels, index, bufsize, zoom, rate }),
        );
        const result = scopeInfo(answer);
        if (!result) {
          if (alive) {
            setError(
              `cannot scope: the answer ${JSON.stringify(answer)} is not a scope`,
            );
          }
          return;
        }
        id = result.scope;
        if (!alive) {
          await unscope(sclang, result.scope);
          return;
        }
        setError(undefined);
        setInfo(result);
        setTimeZoom(zoomOf(result.cycle));
      } catch (scopeError) {
        if (alive) {
          setError(`cannot scope: ${errorMessage(scopeError)}`);
        }
      }
    };
    // open shows its own failure.
    void open();
    return () => {
      alive = false;
      offPages();
      shown.page = undefined;
      shown.dirty = true;
      setInfo(undefined);
      setTimeZoom(undefined);
      if (id !== undefined) {
        void unscope(sclang, id);
      }
    };
  }, [sclang, ready, numChannels, index, bufsize, zoom, rate]);

  useEffect(() => {
    Object.assign(view.current, {
      style,
      yZoom,
      rate: info?.rate ?? "audio",
      dirty: true,
    });
  }, [style, yZoom, info?.rate]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) {
      return;
    }
    const resize = new ResizeObserver(() => {
      const ratio = pixelRatio();
      element.width = Math.max(1, Math.round(element.clientWidth * ratio));
      element.height = Math.max(1, Math.round(element.clientHeight * ratio));
      view.current.dirty = true;
    });
    resize.observe(element);
    let frame = requestAnimationFrame(function paint() {
      if (view.current.dirty) {
        view.current.dirty = false;
        draw(element, view.current);
      }
      frame = requestAnimationFrame(paint);
    });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, []);

  /** Sends `params` to the scope of the widget, like a control of the window, and shows what sclang kept. */
  const change = useMemo(() => {
    const send = async (params: ScopeParams & { scope: string }) => {
      try {
        const answer = await sclang.call("displays.scope", scopeParams(params));
        const result = scopeInfo(answer);
        if (!result) {
          setError(
            `cannot change the scope: the answer ${JSON.stringify(answer)} is not a scope`,
          );
          return;
        }
        setInfo(result);
        setError(undefined);
      } catch (changeError) {
        setError(`cannot change the scope: ${errorMessage(changeError)}`);
      }
    };
    return {
      now: send,
      perFrame: oncePerFrame<ScopeParams & { scope: string }>((params) => {
        // send shows its own failure.
        void send(params);
      }, requestAnimationFrame),
    };
  }, [sclang]);

  const enabled = ready && info !== undefined;
  return (
    <div className={styles["scope"]}>
      <ScopeControls
        info={info}
        start={{ index, numChannels, rate }}
        enabled={enabled}
        style={style}
        onStyle={setStyle}
        change={change.now}
      />
      <ZoomFrame
        className={styles["frame"]}
        x={{
          label: "cycle",
          zoom: timeZoom ?? zoom ?? 1,
          min: zoomOf(info?.bufsize ?? bufsize ?? DEFAULT_BUFSIZE),
          max: zoomOf(MIN_CYCLE),
          defaultZoom: zoom ?? 1,
          onZoomChange: (next) => {
            if (!info) {
              return;
            }
            setTimeZoom(next);
            change.perFrame({
              scope: info.scope,
              zoom: next,
            });
          },
        }}
        y={{
          label: "yZoom",
          zoom: yZoom,
          min: Y_ZOOM.min,
          max: Y_ZOOM.max,
          defaultZoom: startYZoom ?? 1,
          onZoomChange: setYZoom,
        }}
      >
        <canvas ref={canvas} className={styles["view"]} />
      </ZoomFrame>
      <ScopeNote error={error} warning={xyWarning(style, info)} ready={ready} />
    </div>
  );
}

interface ScopeControlsProps {
  readonly info: ScopeInfo | undefined;
  /** The props of the widget, which the controls show until sclang answers. */
  readonly start: {
    readonly index: number | undefined;
    readonly numChannels: number | undefined;
    readonly rate: ScopeRate | undefined;
  };
  readonly enabled: boolean;
  readonly style: number;
  readonly onStyle: (style: number) => void;
  /** Sends `params` to the scope of the widget, and settles once the widget shows what sclang kept. */
  readonly change: (params: ScopeParams & { scope: string }) => Promise<void>;
}

/** The controls of the window of a Stethoscope: the rate, the index and the channels of the bus, and the style. */
function ScopeControls({
  info,
  start,
  enabled,
  style,
  onStyle,
  change,
}: ScopeControlsProps): ReactElement {
  return (
    <div className={styles["controls"]}>
      <ToggleGroup
        aria-label="rate"
        variant="outline"
        size="sm"
        value={[info?.rate ?? start.rate ?? "audio"]}
        disabled={!enabled}
        onValueChange={(values) => {
          const [selected] = values;
          if (info && isScopeRate(selected) && selected !== info.rate) {
            // change shows its own failure.
            void change({ scope: info.scope, rate: selected });
          }
        }}
      >
        <ToggleGroupItem value="audio">Audio</ToggleGroupItem>
        <ToggleGroupItem value="control">Control</ToggleGroupItem>
      </ToggleGroup>
      <ScopeField
        label="index"
        value={info?.index ?? start.index ?? 0}
        min={0}
        disabled={!enabled}
        onCommit={async (value) =>
          await (info && change({ scope: info.scope, index: value }))
        }
      />
      <ScopeField
        label="channels"
        value={info?.numChannels ?? start.numChannels ?? 2}
        min={1}
        max={128}
        disabled={!enabled}
        onCommit={async (value) =>
          await (info && change({ scope: info.scope, numChannels: value }))
        }
      />
      <span className={styles["gap"]} />
      <ToggleGroup
        aria-label="style"
        variant="outline"
        size="sm"
        value={[String(style)]}
        onValueChange={(values) => {
          const selected = Number(values[0]);
          if (STYLES[selected] !== undefined) {
            onStyle(selected);
          }
        }}
      >
        {STYLES.map((name, number) => (
          <ToggleGroupItem key={name} value={String(number)}>
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** The warning of a Stethoscope in the X/Y style with one channel. */
function xyWarning(
  style: number,
  info: ScopeInfo | undefined,
): string | undefined {
  return style === 2 && info !== undefined && info.numChannels < 2
    ? "x/y scoping with one channel only; y will be a constant 0"
    : undefined;
}

/** The note under the view: an error, else a warning, else whether sclang is ready. */
function ScopeNote({
  error,
  warning,
  ready,
}: {
  readonly error: string | undefined;
  readonly warning: string | undefined;
  readonly ready: boolean;
}): ReactElement | null {
  if (error !== undefined) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (warning !== undefined) {
    return (
      <Alert>
        <AlertDescription>{warning}</AlertDescription>
      </Alert>
    );
  }
  return ready ? null : <p className={styles["note"]}>waiting for sclang</p>;
}

interface ScopeFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max?: number;
  readonly disabled: boolean;
  /** Sends a new value, and settles once `value` holds what sclang kept. */
  readonly onCommit: (value: number) => Promise<unknown> | undefined;
}

/**
 * A field that sends its value at the end of each gesture, like the action of a NumberBox, and shows it until sclang
 * answers.
 */
function ScopeField({
  label,
  value,
  min,
  max,
  disabled,
  onCommit,
}: ScopeFieldProps): ReactElement {
  /** The value of a scrub, then the value sent until its answer. */
  const [draft, setDraft] = useState<number>();
  return (
    <div className={styles["field"]}>
      <ParameterField
        label={label}
        size="sm"
        smallStep={1}
        value={draft ?? value}
        min={min}
        {...(max === undefined ? {} : { max })}
        disabled={disabled}
        onValueChange={(next) => {
          setDraft(next);
        }}
        onValueCommit={(next) => {
          if (next === value) {
            setDraft(undefined);
            return;
          }
          const settle = async () => {
            try {
              await onCommit(next);
            } finally {
              setDraft((current) => (current === next ? undefined : current));
            }
          };
          // onCommit shows its own failure.
          void settle();
        }}
      />
    </div>
  );
}

/** Draws the page of `view` like a ScopeView: Tracks, Overlay or X/Y, on black. */
function draw(canvas: HTMLCanvasElement, view: View) {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  context.fillStyle = "black";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const { page, style, yZoom } = view;
  if (!page || page.frames === 0) {
    return;
  }
  context.fillStyle = WAVE_COLORS[view.rate];
  context.strokeStyle = WAVE_COLORS[view.rate];
  if (style === 2) {
    context.lineWidth = pixelRatio();
    drawXY(context, page, yZoom);
    return;
  }
  drawBands(context, page, {
    bands: style === 0 ? page.numChannels : 1,
    yZoom,
  });
}

/** Draws the first channel of `page` against the second, like the X/Y style. */
function drawXY(
  context: CanvasRenderingContext2D,
  page: ScopePage,
  yZoom: number,
) {
  const { width, height } = context.canvas;
  const channels = page.numChannels;
  context.beginPath();
  for (let frame = 0; frame < page.frames; frame++) {
    const x = ((1 + (page.data[frame * channels] ?? 0) * yZoom) * width) / 2;
    const y =
      ((1 -
        (channels > 1 ? (page.data[frame * channels + 1] ?? 0) : 0) * yZoom) *
        height) /
      2;
    if (frame === 0) {
      context.moveTo(x, y);
    } else {
      context.lineTo(x, y);
    }
  }
  context.stroke();
}

/** Draws each channel of `page` in a band of its own, like the Tracks style, or all in one band, like Overlay. */
function drawBands(
  context: CanvasRenderingContext2D,
  page: ScopePage,
  layout: { bands: number; yZoom: number },
) {
  const { width, height } = context.canvas;
  const { bands, yZoom } = layout;
  const band = height / bands;
  for (let channel = 0; channel < page.numChannels; channel++) {
    const top = bands === 1 ? 0 : channel * band;
    const center = top + band / 2;
    const scale = (yZoom * band) / 2;
    const ranges = columnRanges(page, channel, width);
    context.save();
    context.beginPath();
    context.rect(0, top, width, band);
    context.clip();
    for (let column = 0; column < width; column++) {
      const high = center - (ranges[2 * column + 1] ?? 0) * scale;
      const low = center - (ranges[2 * column] ?? 0) * scale;
      context.fillRect(column, high, 1, Math.max(1, low - high));
    }
    context.restore();
  }
}
