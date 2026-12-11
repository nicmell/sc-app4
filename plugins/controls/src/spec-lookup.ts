import { useEffect, useRef, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { useSclang, useSclangReady } from "sclang-rpc/react";

import { explicitSpec } from "./spec.ts";

import type { Spec, SpecProps, Warp, WarpName } from "./spec.ts";
import type { Requester } from "./variable.ts";
import type {
  Handle,
  ObjectDetail,
  ObjectRef,
  SclangService,
} from "sclang-rpc";

/** The Warp classes of sclang that `spec.ts` maps, but CurveWarp, whose specifier is its curve. */
const WARP_CLASSES: Readonly<Record<string, WarpName>> = {
  LinearWarp: "lin",
  ExponentialWarp: "exp",
  SineWarp: "sin",
  CosineWarp: "cos",
  FaderWarp: "amp",
  DbFaderWarp: "db",
};

/** The spec that sclang gives a variable, or the class of a warp that the control does not map. */
export type SclangSpec =
  | { readonly spec: Spec; readonly units: string }
  | { readonly unknownWarp: string };

/** The number of a Float or an Integer: inf, -inf and nan have no `value`, only their `string` (Objects.sc). */
function numberOf(ref: ObjectRef, what: string): number {
  if (typeof ref.value === "number") {
    return ref.value;
  }
  switch (ref.string) {
    case "inf": {
      return Infinity;
    }
    case "-inf": {
      return -Infinity;
    }
    case "nan": {
      return NaN;
    }
    default: {
      throw new Error(`${what} is ${ref.string}, not a number`);
    }
  }
}

/** The slot `key` of an inspected object. */
function slotOf(detail: ObjectDetail, key: string, what: string): ObjectRef {
  const slot = detail.children.find((child) => child.key === key)?.ref;
  if (!slot) {
    throw new Error(`${what}, ${detail.string}, has no ${key}`);
  }
  return slot;
}

function handleOf(ref: ObjectRef, what: string): Handle {
  if (ref.handle === undefined) {
    throw new Error(`${what} is ${ref.string}`);
  }
  return ref.handle;
}

/** The warp of a ControlSpec, from the slot `warp`: a CurveWarp needs a second `inspect`, for its curve. */
async function warpOf(
  sclang: Requester,
  warp: ObjectRef,
  what: string,
): Promise<Warp | undefined> {
  if (warp.class === "CurveWarp") {
    const detail = await sclang.request("inspect", {
      target: { handle: handleOf(warp, what) },
    });
    return numberOf(slotOf(detail, "curve", what), `the curve of ${what}`);
  }
  return WARP_CLASSES[warp.class];
}

/**
 * The spec of ~`name`, in the order of `EnvirGui:getSpec` for an environment: `Spec.specs.at(\name)`, else
 * `Spec.guess(\name, value)`. A guess gives no units: its units `\guess` mark the guess. It releases no handle.
 */
export async function lookupSpec(
  sclang: Requester,
  name: string,
  value: number,
): Promise<SclangSpec> {
  const specs = await sclang.request("perform", {
    target: { class: "Spec" },
    selector: "specs",
  });
  let spec = await sclang.request("perform", {
    target: { handle: handleOf(specs, "Spec.specs") },
    selector: "at",
    args: [{ sym: name }],
  });
  const guessed = spec.class === "Nil";
  if (guessed) {
    spec = await sclang.request("perform", {
      target: { class: "Spec" },
      selector: "guess",
      args: [{ sym: name }, { float: value }],
    });
  }
  const what = `the spec of ~${name}`;
  const detail = await sclang.request("inspect", {
    target: { handle: handleOf(spec, what) },
  });
  const warpSlot = slotOf(detail, "warp", what);
  const warp = await warpOf(sclang, warpSlot, what);
  if (warp === undefined) {
    return { unknownWarp: warpSlot.class };
  }
  const units = slotOf(detail, "units", what).value;
  return {
    spec: {
      minval: numberOf(slotOf(detail, "minval", what), `the minval of ${what}`),
      maxval: numberOf(slotOf(detail, "maxval", what), `the maxval of ${what}`),
      warp,
      step: numberOf(slotOf(detail, "step", what), `the step of ${what}`),
    },
    units: !guessed && typeof units === "string" ? units : "",
  };
}

/** The lookups of the page for each service, by name: the controls of one name share one spec. */
const lookups = new WeakMap<SclangService, Map<string, Promise<SclangSpec>>>();

/**
 * The spec of ~`name` for the page: the first lookup of the name runs, at `value`, and the later ones share its answer,
 * as the rows of one `EnvirGui` keep the spec that it guessed. A failed lookup leaves the cache. So does every lookup
 * when sclang stops answering: a recompile makes `Spec.specs` again.
 */
async function pageSpec(
  sclang: SclangService,
  name: string,
  value: number,
): Promise<SclangSpec> {
  let byName = lookups.get(sclang);
  if (byName === undefined) {
    const created = new Map<string, Promise<SclangSpec>>();
    sclang.onReady((ready) => {
      if (!ready) {
        created.clear();
      }
    });
    lookups.set(sclang, created);
    byName = created;
  }
  const cached = byName.get(name);
  if (cached !== undefined) {
    return await cached;
  }
  const lookup = lookupSpec(sclang, name, value);
  byName.set(name, lookup);
  try {
    return await lookup;
  } catch (error) {
    if (byName.get(name) === lookup) {
      byName.delete(name);
    }
    throw error;
  }
}

/** The range of a knob or a fader, from its props or from the spec of sclang. */
export interface ControlRange {
  /** The spec of the control, or undefined while it takes no input: the lookup runs, failed, or met an unknown warp. */
  readonly spec: Spec | undefined;
  /** The units of the readout. */
  readonly units: string;
  /** Why the range is missing, or nothing. */
  readonly note: string;
}

/** The answer of the lookup of the spec of the variable `name`. */
interface Found {
  readonly name: string;
  readonly result?: SclangSpec;
  readonly error?: string;
}

/**
 * The range of a control on ~`name`. Without `minval` and `maxval` in `props`, it is the spec of sclang for the page,
 * looked up at the first number `value` of the variable. An explicit `step` or `units` wins over the one of that spec.
 */
export function useControlRange(
  name: string,
  value: number | undefined,
  props: SpecProps,
): ControlRange {
  const sclang = useSclang();
  const ready = useSclangReady();
  const explicit = explicitSpec(props);
  const wanted = explicit === undefined;
  const [found, setFound] = useState<Found>();
  /** The name of the last lookup that started: the answer of an older one comes too late. */
  const started = useRef<string | undefined>(undefined);

  // When sclang stops answering, the page forgets its specs, and so does the control.
  useEffect(() => {
    if (!ready) {
      return;
    }
    return () => {
      started.current = undefined;
      setFound(undefined);
    };
  }, [ready]);

  useEffect(() => {
    if (
      !wanted ||
      !ready ||
      name === "" ||
      value === undefined ||
      started.current === name
    ) {
      return;
    }
    started.current = name;
    const look = async () => {
      try {
        const result = await pageSpec(sclang, name, value);
        if (started.current === name) {
          setFound({ name, result });
        }
      } catch (error) {
        if (started.current === name) {
          // The next change of the value or of the connection tries again.
          started.current = undefined;
          setFound({
            name,
            error: `cannot read the spec of ~${name}: ${errorMessage(error)}`,
          });
        }
      }
    };
    // look shows its own failure.
    void look();
  }, [sclang, ready, name, wanted, value]);

  const units = props.units ?? "";
  if (explicit !== undefined) {
    return { spec: explicit, units, note: "" };
  }
  const answer = found?.name === name ? found : undefined;
  if (answer?.error !== undefined) {
    return { spec: undefined, units, note: answer.error };
  }
  const result = answer?.result;
  if (result === undefined) {
    return { spec: undefined, units, note: "" };
  }
  if ("unknownWarp" in result) {
    return {
      spec: undefined,
      units,
      note: `the spec of ~${name} has the warp ${result.unknownWarp}, which the control cannot map`,
    };
  }
  return {
    spec: { ...result.spec, step: props.step ?? result.spec.step },
    units: units === "" ? result.units : units,
    note: "",
  };
}
