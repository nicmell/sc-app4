import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, RpcError } from "sclang-rpc";
import { useSclang, useSclangReady } from "sclang-rpc/react";

import { oncePerFrame } from "./once-per-frame.ts";

import type { Handle, ObjectRef, SclangService } from "sclang-rpc";

/** The props of a widget that binds a control to a ~variable. */
export interface VariableProps {
  /** The name of the ~variable, without the tilde. */
  readonly variable?: string;
  /** The label of the control, or the name of the variable when it is empty. */
  readonly label?: string;
}

/** What the requests of a control use of a connection: a SclangService, or the SclangClient of a test. */
export type Requester = Pick<SclangService, "request">;

/** Where a control writes: ~`name`, how its value goes there, and the handle of `currentEnvironment`. */
export interface Binding {
  readonly name: string;
  /** `put` on the environment for a number, `set` on the variable for a Bus. */
  readonly kind: "number" | "bus";
  readonly environment: Handle;
}

/** The interval of the checks of a subscription, in seconds: that of a JITGui. */
const DT = 0.1;

/** What a ~variable holds, as a control sees it. */
type Holding =
  | { kind: "number"; value: number }
  | { kind: "bus" }
  | { kind: "nil" }
  | { kind: "other"; className: string };

/** The number of `ref`, or undefined for an object that is no number. */
function numberOf(ref: ObjectRef): number | undefined {
  return typeof ref.value === "number" ? ref.value : undefined;
}

function holdingOf(ref: ObjectRef): Holding {
  if (typeof ref.value === "number") {
    return { kind: "number", value: ref.value };
  }
  if (ref.class === "Bus") {
    return { kind: "bus" };
  }
  if (ref.class === "Nil") {
    return { kind: "nil" };
  }
  return { kind: "other", className: ref.class };
}

/** The handle of `currentEnvironment`, from `roots`. */
export async function environmentHandle(sclang: Requester): Promise<Handle> {
  const roots = await sclang.request("roots");
  const handle = roots.find((root) => root.name === "currentEnvironment")?.ref
    .handle;
  if (handle === undefined) {
    throw new Error("sclang gives no currentEnvironment");
  }
  return handle;
}

/**
 * Writes `value` to the variable of `binding`: `currentEnvironment.put(\name, value)` for a number, as an EnvirGui
 * does, and `~name.set(value)` for a Bus. Gives the handle of the environment that it wrote through: when the handle
 * of `binding` is gone (-32002), it asks `roots` again, and puts once more through the new handle.
 */
export async function writeVariable(
  sclang: Requester,
  binding: Binding,
  value: number,
): Promise<Handle> {
  const { name, kind, environment } = binding;
  if (kind === "bus") {
    await sclang.request("perform", {
      target: { env: name },
      selector: "set",
      args: [{ float: value }],
    });
    return environment;
  }
  const put = async (handle: Handle) => {
    await sclang.request("perform", {
      target: { handle },
      selector: "put",
      args: [{ sym: name }, { float: value }],
    });
    return handle;
  };
  try {
    return await put(environment);
  } catch (error) {
    if (!(error instanceof RpcError) || error.code !== -32002) {
      throw error;
    }
    return await put(await environmentHandle(sclang));
  }
}

/** Subscribes to ~`name` itself, as a JITGui follows its object. */
async function followVariable(
  sclang: Requester,
  name: string,
): Promise<{ subscription: string; ref: ObjectRef }> {
  return await sclang.request("subscribe", { target: { env: name }, dt: DT });
}

/** Subscribes to `~name.getSynchronous`, the value of the Bus in ~`name`. */
async function followBus(
  sclang: Requester,
  name: string,
): Promise<{ subscription: string; ref: ObjectRef }> {
  return await sclang.request("subscribe", {
    target: { env: name },
    selector: "getSynchronous",
    dt: DT,
  });
}

/** Ends `subscription` in sclang, as best effort. */
async function unsubscribe(
  sclang: Requester,
  subscription: string,
): Promise<void> {
  try {
    await sclang.request("unsubscribe", { subscription });
  } catch {
    // A sclang that is gone ended its subscriptions with it.
  }
}

/** The indefinite article of a class name, as `Object:printOn` of sclang writes it. */
function article(className: string): string {
  return /^[AEIOU]/u.test(className) ? "an" : "a";
}

/** What the hook shows of the variable `name`. */
interface Shown {
  readonly name: string;
  readonly holding?: Holding | undefined;
  readonly value?: number | undefined;
  readonly error?: string | undefined;
}

/** A ~variable of sclang, as a control follows and writes it. */
export interface Variable {
  /** The number in the variable, or the value of its Bus, or undefined while it holds neither. */
  readonly value: number | undefined;
  /** Whether the control takes input: sclang answers, and the variable gives a number. */
  readonly enabled: boolean;
  /** The note under the control: why it takes no input, or the error of the last request, or nothing. */
  readonly note: string;
  /** Shows `value` at once, and writes it to the variable at most once per frame. */
  readonly set: (value: number) => void;
}

/**
 * Follows ~`name` with one subscription, as a JITGui follows its object, and binds the control by the class of the
 * value: a number, a Bus through `getSynchronous`, or no input for any other class. It releases no handle. Why:
 * docs/plugins.md, The plugin controls.
 */
export function useVariable(name: string): Variable {
  const sclang = useSclang();
  const ready = useSclangReady();
  const [shown, setShown] = useState<Shown>({ name });
  /** Writes a value through the requests of the binding that runs. */
  const writer = useRef<((value: number) => void) | undefined>(undefined);

  useEffect(() => {
    if (!ready || name === "") {
      return;
    }
    let alive = true;
    let environment: Handle | undefined;
    let kind: Binding["kind"] | undefined;
    let main: string | undefined;
    /** The subscription of getSynchronous: an object while its request runs, with the id once it answers. */
    let bus: { subscription?: string } | undefined;

    const update = (patch: Omit<Shown, "name">) => {
      if (alive) {
        setShown((current) => ({
          ...(current.name === name ? current : {}),
          ...patch,
          name,
        }));
      }
    };

    const stopBus = () => {
      if (bus?.subscription !== undefined) {
        void unsubscribe(sclang, bus.subscription);
      }
      bus = undefined;
    };

    const startBus = async () => {
      const request: { subscription?: string } = {};
      bus = request;
      try {
        const result = await followBus(sclang, name);
        if (!alive || bus !== request) {
          await unsubscribe(sclang, result.subscription);
          return;
        }
        request.subscription = result.subscription;
        update({ value: numberOf(result.ref) });
      } catch (error) {
        if (bus === request) {
          bus = undefined;
          update({
            error: `cannot follow ~${name}.getSynchronous: ${errorMessage(error)}`,
          });
        }
      }
    };

    /** Binds the control to `ref`, the new value of ~name. */
    const show = (ref: ObjectRef) => {
      const holding = holdingOf(ref);
      if (holding.kind === "bus") {
        kind = "bus";
        if (bus === undefined) {
          update({ holding, value: undefined, error: undefined });
          // startBus shows its own failure.
          void startBus();
        } else {
          update({ holding, error: undefined });
        }
        return;
      }
      stopBus();
      kind = holding.kind === "number" ? "number" : undefined;
      update({
        holding,
        value: holding.kind === "number" ? holding.value : undefined,
        error: undefined,
      });
    };

    const offChanged = sclang.on("changed", ({ subscription, ref }) => {
      if (subscription === main) {
        show(ref);
      } else if (subscription === bus?.subscription) {
        update({ value: numberOf(ref) });
      }
    });

    const start = async () => {
      try {
        const handle = await environmentHandle(sclang);
        const result = await followVariable(sclang, name);
        if (!alive) {
          await unsubscribe(sclang, result.subscription);
          return;
        }
        environment = handle;
        main = result.subscription;
        show(result.ref);
      } catch (error) {
        update({ error: `cannot follow ~${name}: ${errorMessage(error)}` });
      }
    };

    const write = async (value: number) => {
      if (environment === undefined || kind === undefined) {
        return;
      }
      try {
        environment = await writeVariable(
          sclang,
          { name, kind, environment },
          value,
        );
        update({ error: undefined });
      } catch (error) {
        update({ error: `cannot set ~${name}: ${errorMessage(error)}` });
      }
    };
    const send = (value: number) => {
      // write shows its own failure.
      void write(value);
    };
    writer.current = send;

    // start shows its own failure.
    void start();
    return () => {
      alive = false;
      offChanged();
      // A value from before a new hello can be stale: the range of the control would be looked up from it.
      setShown({ name });
      if (writer.current === send) {
        writer.current = undefined;
      }
      if (main !== undefined) {
        void unsubscribe(sclang, main);
      }
      stopBus();
    };
  }, [sclang, ready, name]);

  const send = useMemo(
    () =>
      oncePerFrame<number>((value) => {
        writer.current?.(value);
      }, requestAnimationFrame),
    [],
  );

  const current: Shown = shown.name === name ? shown : { name };
  let note = "";
  if (name === "") {
    note = "no variable";
  } else if (!ready) {
    note = "waiting for sclang";
  } else if (current.error !== undefined) {
    note = current.error;
  } else if (current.holding?.kind === "nil") {
    note = `~${name} is nil`;
  } else if (current.holding?.kind === "other") {
    const { className } = current.holding;
    note = `~${name} holds ${article(className)} ${className}`;
  }
  return {
    value: current.value,
    enabled: ready && name !== "" && current.value !== undefined,
    note,
    set: (value) => {
      setShown((state) => (state.name === name ? { ...state, value } : state));
      send(value);
    },
  };
}
