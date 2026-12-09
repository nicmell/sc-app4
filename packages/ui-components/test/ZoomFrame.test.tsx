import assert from "node:assert/strict";

import { afterEach, test } from "@rstest/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ZoomFrame } from "../src/index.ts";

import type { ZoomAxis } from "../src/index.ts";

afterEach(() => {
  cleanup();
});

/** An axis from 0.125 to 16 at `zoom`, which records each zoom that the frame asks for in `changes`. */
function axis(
  label: string,
  changes: number[],
  { zoom = 1, defaultZoom = 1 } = {},
): ZoomAxis {
  return {
    label,
    zoom,
    min: 0.125,
    max: 16,
    defaultZoom,
    onZoomChange: (next) => {
      changes.push(next);
    },
  };
}

/** Dispatches a wheel event on `target`, and returns false if a listener called preventDefault. */
function wheel(
  target: Element,
  { deltaY, metaKey = false, ctrlKey = false }: WheelInit,
): boolean {
  const event = new WheelEvent("wheel", {
    deltaY,
    bubbles: true,
    cancelable: true,
  });
  // happy-dom 21 leaves the modifier keys out of a WheelEvent.
  Object.defineProperties(event, {
    metaKey: { value: metaKey },
    ctrlKey: { value: ctrlKey },
  });
  return fireEvent(target, event);
}

interface WheelInit {
  deltaY: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
}

test("mod or Ctrl with the wheel over the view zooms time, and a plain wheel stays with the page", () => {
  const time: number[] = [];
  const levels: number[] = [];
  render(
    <ZoomFrame x={axis("Time", time)} y={axis("Levels", levels)}>
      <p>picture</p>
    </ZoomFrame>,
  );
  const view = screen.getByText("picture");
  assert.equal(wheel(view, { deltaY: 100 }), true);
  assert.deepEqual(time, []);
  // Chromium and WebKit send a trackpad pinch as a wheel with ctrlKey.
  assert.equal(wheel(view, { deltaY: -50, metaKey: true }), false);
  assert.equal(wheel(view, { deltaY: -50, ctrlKey: true }), false);
  assert.equal(time.length, 2);
  assert.ok(time.every((zoom) => zoom > 1));
  assert.deepEqual(levels, []);
});

test("mod with the wheel over the level bar zooms the levels and not time, and stops at their end", () => {
  const time: number[] = [];
  const levels: number[] = [];
  render(
    <ZoomFrame x={axis("Time", time)} y={axis("Levels", levels)}>
      <p>picture</p>
    </ZoomFrame>,
  );
  const bar = screen.getByRole("slider", { name: "Levels" });
  for (let turn = 0; turn < 20; turn++) {
    wheel(bar, { deltaY: -50, metaKey: true });
  }
  assert.deepEqual(time, []);
  assert.equal(levels.at(-1), 16);
  assert.ok(levels.every((zoom) => zoom <= 16));
});

test("the keys of a focused bar zoom its axis, and 0 brings back its start", () => {
  const time: number[] = [];
  render(
    <ZoomFrame
      x={axis("Time", time, { zoom: 4, defaultZoom: 2 })}
      y={axis("Levels", [])}
    >
      <p>picture</p>
    </ZoomFrame>,
  );
  const bar = screen.getByRole("slider", { name: "Time" });
  for (const key of ["+", "-", "ArrowUp", "ArrowDown", "Home", "End", "0"]) {
    fireEvent.keyDown(bar, { key });
  }
  const [plus = 0, minus = 0, up = 0, down = 0, ...ends] = time;
  assert.ok(plus > 4 && minus < plus && up > minus && down < up, String(time));
  assert.deepEqual(ends, [0.125, 16, 2]);
});
