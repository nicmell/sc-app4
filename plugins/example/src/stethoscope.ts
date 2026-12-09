import type { ScopePage, ScopeRate } from "./scope-api.ts";

/** The colors of the waves of a Stethoscope, from its updateColors. */
export const WAVE_COLORS: Record<ScopeRate, string> = {
  audio: "rgb(255, 218, 0)",
  control: "rgb(125, 255, 205)",
};

/** The styles of a ScopeView, by their number. */
export const STYLES = ["Tracks", "Overlay", "X/Y"] as const;

/** The bufsize of Server:scope when the call gives none. */
export const DEFAULT_BUFSIZE = 4096;

/** The fewest frames of a page: the end of the cycleSpec of Stethoscope, ControlSpec(bufsize, 64, \exponential). */
export const MIN_CYCLE = 64;

/** The range of yZoom: the yZoomSpec of Stethoscope, ControlSpec(0.125, 16, \exponential). */
export const Y_ZOOM = { min: 0.125, max: 16 } as const;

/** The zoom of Server:scope that shows `cycle` frames: zoom 1 shows 1024. */
export function zoomOf(cycle: number): number {
  return 1024 / cycle;
}

/** The frames of a page at `zoom`, as ExampleScope rounds them between `bufsize` and 64. */
export function cycleOf(zoom: number, bufsize: number): number {
  return Math.round(Math.min(bufsize, Math.max(MIN_CYCLE, 1024 / zoom)));
}

/**
 * The lowest and the highest sample of `channel` in each of `columns` columns of `page`, as pairs. A column
 * also takes the first frame of the next one, so that the line of the wave has no gaps.
 */
export function columnRanges(
  page: ScopePage,
  channel: number,
  columns: number,
): Float32Array {
  const { frames, numChannels, data } = page;
  const ranges = new Float32Array(2 * columns);
  for (let column = 0; column < columns; column++) {
    const first = Math.min(frames - 1, Math.floor((column * frames) / columns));
    const last = Math.min(
      frames - 1,
      Math.max(first + 1, Math.floor(((column + 1) * frames) / columns)),
    );
    let low = Infinity;
    let high = -Infinity;
    for (let frame = first; frame <= last; frame++) {
      const value = data[frame * numChannels + channel];
      if (value === undefined) {
        continue;
      }
      if (value < low) {
        low = value;
      }
      if (value > high) {
        high = value;
      }
    }
    ranges[2 * column] = low;
    ranges[2 * column + 1] = high;
  }
  return ranges;
}
