import { useState } from "react";
import { ZoomFrame } from "ui-components";

import type { ReactElement } from "react";

export const title = "Zoom frame";

/** The points of a sine wave of 128 frames, over `frames` frames at `levels` times its height, in a box of 400 by 200. */
function sinePoints(frames: number, levels: number): string {
  const points: string[] = [];
  for (let column = 0; column <= 400; column++) {
    const frame = (column / 400) * frames;
    const sample = Math.sin((2 * Math.PI * frame) / 128);
    points.push(`${String(column)},${String(100 - sample * levels * 90)}`);
  }
  return points.join(" ");
}

/** A wave in a ZoomFrame, whose axes zoom like those of a scope: time from 4096 frames to 64, and the levels. */
export default function ZoomFrameDemo(): ReactElement {
  const [time, setTime] = useState(1);
  const [levels, setLevels] = useState(1);
  return (
    <ZoomFrame
      className="zoom"
      x={{
        label: "Time",
        zoom: time,
        min: 0.25,
        max: 16,
        defaultZoom: 1,
        onZoomChange: setTime,
      }}
      y={{
        label: "Levels",
        zoom: levels,
        min: 0.125,
        max: 16,
        defaultZoom: 1,
        onZoomChange: setLevels,
      }}
    >
      <svg
        className="wave"
        viewBox="0 0 400 200"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline points={sinePoints(1024 / time, levels)} />
      </svg>
    </ZoomFrame>
  );
}
