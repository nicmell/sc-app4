import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { useSclang, useSclangReady } from "sclang-rpc/react";

import { oncePerFrame } from "./scale.ts";
import {
  ScopePages,
  isScopeRate,
  scopeInfo,
  scopeParams,
} from "./scope-api.ts";
import styles from "./scope.module.css";
import {
  columnRanges,
  cycleAt,
  cyclePosition,
  STYLES,
  WAVE_COLORS,
  yZoomAt,
  yZoomPosition,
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

/** The parameters of Server:scope, for the first call of scope. */
export interface ScopeProps {
  readonly numChannels?: number;
  readonly index?: number;
  readonly bufsize?: number;
  readonly zoom?: number;
  readonly rate?: ScopeRate;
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
    await sclang.call("example.unscope", { scope: id });
  } catch {
    // A sclang that is gone ended its scopes with it.
  }
}

/** The device pixels of one CSS pixel, or 1 where the browser tells none. */
function pixelRatio(): number {
  return window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
}

/** The note under the view, without an error or a warning: the frames of a cycle. */
function cycleNote(ready: boolean, info: ScopeInfo | undefined): string {
  if (!ready) {
    return "waiting for sclang";
  }
  return info ? `${info.cycle} frames` : "";
}

/** The window of a Stethoscope: the scope of a bus, with the controls of the window. */
export default function Scope({
  numChannels,
  index,
  bufsize,
  zoom,
  rate,
}: ScopeProps): ReactElement {
  const sclang = useSclang();
  const ready = useSclangReady();
  /** The settings that sclang kept, or undefined while the widget has no scope. */
  const [info, setInfo] = useState<ScopeInfo>();
  /** The error of the last call of scope. */
  const [error, setError] = useState<string>();
  const [style, setStyle] = useState(0);
  const [yZoom, setYZoom] = useState(1);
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
    const offPages = sclang.onOsc("/example/scope", (args) => {
      pages.push(args);
    });
    const open = async () => {
      try {
        const answer = await sclang.call(
          "example.scope",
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
        const answer = await sclang.call("example.scope", scopeParams(params));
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
  const warning =
    style === 2 && info !== undefined && info.numChannels < 2
      ? "x/y scoping with one channel only; y will be a constant 0"
      : undefined;
  const note = error ?? warning ?? cycleNote(ready, info);
  return (
    <div className={styles["scope"]}>
      <div className={styles["controls"]}>
        <select
          aria-label="rate"
          value={info?.rate ?? "audio"}
          disabled={!enabled}
          onChange={(event) => {
            const selected = event.target.value;
            if (info && isScopeRate(selected)) {
              // change.now shows its own failure.
              void change.now({ scope: info.scope, rate: selected });
            }
          }}
        >
          <option value="audio">Audio</option>
          <option value="control">Control</option>
        </select>
        <NumberBox
          label="index"
          value={info?.index}
          min={0}
          max={Infinity}
          disabled={!enabled}
          onValue={async (value) =>
            await (info && change.now({ scope: info.scope, index: value }))
          }
        />
        <NumberBox
          label="channels"
          value={info?.numChannels}
          min={1}
          max={128}
          disabled={!enabled}
          onValue={async (value) =>
            await (info &&
              change.now({ scope: info.scope, numChannels: value }))
          }
        />
        <span className={styles["gap"]} />
        <select
          aria-label="style"
          value={style}
          onChange={(event) => {
            setStyle(Number(event.target.value));
          }}
        >
          {STYLES.map((name, number) => (
            <option key={name} value={number}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <canvas ref={canvas} className={styles["view"]} />
      <input
        type="range"
        aria-label="yZoom"
        className={styles["yZoom"]}
        min={0}
        max={1}
        step={0.001}
        value={yZoomPosition(yZoom)}
        onChange={(event) => {
          setYZoom(yZoomAt(Number(event.target.value)));
        }}
      />
      <input
        type="range"
        aria-label="cycle"
        className={styles["cycle"]}
        min={0}
        max={1}
        step={0.001}
        value={info ? cyclePosition(info.cycle, info.bufsize) : 0}
        disabled={!enabled}
        onChange={(event) => {
          if (!info) {
            return;
          }
          const cycle = cycleAt(Number(event.target.value), info.bufsize);
          setInfo({ ...info, cycle });
          change.perFrame({ scope: info.scope, zoom: zoomOf(cycle) });
        }}
      />
      <p className={styles["note"]}>{note}</p>
    </div>
  );
}

interface NumberBoxProps {
  readonly label: string;
  readonly value: number | undefined;
  readonly min: number;
  readonly max: number;
  readonly disabled: boolean;
  /** Sends a new value, and settles once `value` holds what sclang kept. */
  readonly onValue: (value: number) => Promise<unknown> | undefined;
}

/** A box that sends its value on Enter, on blur and at each step of the arrow keys, like the action of a NumberBox. */
function NumberBox({
  label,
  value,
  min,
  max,
  disabled,
  onValue,
}: NumberBoxProps) {
  /** The text of the box while it is not `value`: what the user types, then the value sent until its answer. */
  const [draft, setDraft] = useState<string>();
  const typed = () =>
    draft === undefined || draft.trim() === "" ? NaN : Number(draft);
  const send = (next: number) => {
    if (value === undefined || !Number.isFinite(next)) {
      setDraft(undefined);
      return;
    }
    const clipped = Math.min(max, Math.max(min, Math.round(next)));
    if (clipped === value) {
      setDraft(undefined);
      return;
    }
    const sent = String(clipped);
    setDraft(sent);
    const settle = async () => {
      try {
        await onValue(clipped);
      } finally {
        setDraft((current) => (current === sent ? undefined : current));
      }
    };
    // onValue shows its own failure.
    void settle();
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      className={styles["box"]}
      value={draft ?? (value === undefined ? "" : String(value))}
      disabled={disabled}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onBlur={() => {
        send(typed());
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          send(typed());
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
          return;
        }
        event.preventDefault();
        send((value ?? 0) + (event.key === "ArrowUp" ? 1 : -1));
      }}
    />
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
