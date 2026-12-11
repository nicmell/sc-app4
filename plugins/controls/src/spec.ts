/** A warp of a ControlSpec: `\lin` or `\exp` of sclang. */
export type Warp = "lin" | "exp";

/** The range of a control, as a ControlSpec holds it. A `step` of 0 rounds nothing. */
export interface Spec {
  readonly minval: number;
  readonly maxval: number;
  readonly warp: Warp;
  readonly step: number;
}

/** The props of a control that give its spec, as the fields of its widget edit them. */
export interface SpecProps {
  readonly minval?: number | null;
  readonly maxval?: number | null;
  readonly step?: number | null;
  readonly warp?: Warp;
  /** The text after the value in the readout, such as `Hz`. */
  readonly units?: string;
}

/** The spec of `props`: their range when `minval` and `maxval` both hold a number, else 0 to 1, linear. */
export function specOf({ minval, maxval, step, warp }: SpecProps): Spec {
  const rounding = step ?? 0;
  if (typeof minval === "number" && typeof maxval === "number") {
    return { minval, maxval, warp: warp ?? "lin", step: rounding };
  }
  return { minval: 0, maxval: 1, warp: "lin", step: rounding };
}

/** `SimpleNumber:round`: the multiple of `step` nearest to `value`, or `value` for a step of 0. */
function round(value: number, step: number): number {
  return step > 0 ? Math.floor(value / step + 0.5) * step : value;
}

function clip(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/** `ControlSpec:map`: the value at `position`, from 0 to 1, rounded to the step of `spec`. */
export function map(spec: Spec, position: number): number {
  const at = clip(position);
  const value =
    spec.warp === "exp"
      ? (spec.maxval / spec.minval) ** at * spec.minval
      : at * (spec.maxval - spec.minval) + spec.minval;
  return round(value, spec.step);
}

/** `ControlSpec:unmap`: the position of `value`, from 0 to 1. */
export function unmap(spec: Spec, value: number): number {
  const rounded = round(value, spec.step);
  const position =
    spec.warp === "exp"
      ? Math.log(rounded / spec.minval) / Math.log(spec.maxval / spec.minval)
      : (rounded - spec.minval) / (spec.maxval - spec.minval);
  return clip(position);
}

/** The readout of `value`, rounded to 0.001 as the number box of an EZSlider shows it, then `units`. */
export function valueText(value: number, units: string): string {
  const shown = String(Math.round(value * 1000) / 1000);
  return units === "" ? shown : `${shown} ${units}`;
}
