/** The name of a warp in `Warp.warps` of sclang. */
export type WarpName = "lin" | "exp" | "sin" | "cos" | "amp" | "db";

/** A warp as `Warp:asSpecifier` gives it: a name of `Warp.warps`, or the curve of a CurveWarp. */
export type Warp = WarpName | number;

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
  readonly warp?: WarpName;
  /** The text after the value in the readout, such as `Hz`. */
  readonly units?: string;
}

/** The spec of `props` when `minval` and `maxval` both hold a number, else undefined. */
export function explicitSpec({
  minval,
  maxval,
  step,
  warp,
}: SpecProps): Spec | undefined {
  if (typeof minval === "number" && typeof maxval === "number") {
    return { minval, maxval, warp: warp ?? "lin", step: step ?? 0 };
  }
  return undefined;
}

/** `SimpleNumber:round`: the multiple of `step` nearest to `value`, or `value` for a step of 0. */
function round(value: number, step: number): number {
  return step > 0 ? Math.floor(value / step + 0.5) * step : value;
}

function clip(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function dbamp(decibels: number): number {
  return 10 ** (decibels * 0.05);
}

function ampdb(amp: number): number {
  return Math.log10(amp) * 20;
}

/** The mapping of a Warp class of `Spec.sc`: `map` from 0 to 1 into the range, and `unmap` back. */
interface Mapping {
  map: (position: number) => number;
  unmap: (value: number) => number;
}

/** LinearWarp. */
function linear({ minval, maxval }: Spec): Mapping {
  const range = maxval - minval;
  return {
    map: (position) => position * range + minval,
    unmap: (value) => (value - minval) / range,
  };
}

/** CurveWarp, which is a LinearWarp for a curve under 0.001. */
function curved(spec: Spec, curve: number): Mapping {
  if (Math.abs(curve) < 0.001) {
    return linear(spec);
  }
  const grow = Math.exp(curve);
  const a = (spec.maxval - spec.minval) / (1 - grow);
  const b = spec.minval + a;
  return {
    map: (position) => b - a * grow ** position,
    unmap: (value) => Math.log((b - value) / a) / curve,
  };
}

/** The Warp class of `spec.warp`. */
function mappingOf(spec: Spec): Mapping {
  const { minval, maxval, warp } = spec;
  if (typeof warp === "number") {
    return curved(spec, warp);
  }
  const lin = linear(spec);
  // `isPositive` of sclang is `>= 0`.
  const rising = maxval - minval >= 0;
  switch (warp) {
    case "lin": {
      return lin;
    }
    case "exp": {
      return {
        map: (position) => (maxval / minval) ** position * minval,
        unmap: (value) => Math.log(value / minval) / Math.log(maxval / minval),
      };
    }
    case "sin": {
      return {
        map: (position) => lin.map(Math.sin(0.5 * Math.PI * position)),
        unmap: (value) => Math.asin(lin.unmap(value)) / (0.5 * Math.PI),
      };
    }
    case "cos": {
      return {
        map: (position) => lin.map(0.5 - Math.cos(Math.PI * position) * 0.5),
        unmap: (value) => Math.acos(1 - lin.unmap(value) * 2) / Math.PI,
      };
    }
    case "amp": {
      const range = maxval - minval;
      return rising
        ? {
            map: (position) => position ** 2 * range + minval,
            unmap: (value) => Math.sqrt((value - minval) / range),
          }
        : {
            map: (position) => (1 - (1 - position) ** 2) * range + minval,
            unmap: (value) => 1 - Math.sqrt(1 - (value - minval) / range),
          };
    }
    case "db": {
      const low = dbamp(minval);
      const range = dbamp(maxval) - low;
      return {
        map: (position) =>
          ampdb(
            range >= 0
              ? position ** 2 * range + low
              : (1 - (1 - position) ** 2) * range + low,
          ),
        unmap: (value) =>
          rising
            ? Math.sqrt((dbamp(value) - low) / range)
            : 1 - Math.sqrt(1 - (dbamp(value) - low) / range),
      };
    }
  }
}

/** `ControlSpec:map`: the value at `position`, from 0 to 1, rounded to the step of `spec`. */
export function map(spec: Spec, position: number): number {
  return round(mappingOf(spec).map(clip(position, 0, 1)), spec.step);
}

/** `ControlSpec:unmap`: the position of `value`, rounded to the step of `spec` and clipped to its range. */
export function unmap(spec: Spec, value: number): number {
  const low = Math.min(spec.minval, spec.maxval);
  const high = Math.max(spec.minval, spec.maxval);
  return mappingOf(spec).unmap(clip(round(value, spec.step), low, high));
}

/** A number as sclang prints it, rounded to 0.001 as the number box of an EZSlider shows it. */
function numberText(value: number): string {
  if (Number.isNaN(value)) {
    return "nan";
  }
  if (!Number.isFinite(value)) {
    return value > 0 ? "inf" : "-inf";
  }
  return String(Math.round(value * 1000) / 1000);
}

/** The readout of `value`, then `units`. */
export function valueText(value: number, units: string): string {
  const shown = numberText(value);
  return units === "" ? shown : `${shown} ${units}`;
}
