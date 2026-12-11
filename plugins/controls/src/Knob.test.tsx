import assert from "node:assert/strict";

import { afterEach, test } from "@rstest/core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Listeners, RpcError } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";

import Knob from "./Knob.tsx";

import type { KnobProps } from "./Knob.tsx";
import type {
  AllMethods,
  CallArgs,
  NotificationMethod,
  NotificationParams,
  ObjectRef,
  ServiceMethod,
  SclangService,
} from "sclang-rpc";

afterEach(() => {
  cleanup();
});

interface Call {
  method: string;
  params: unknown;
}

/** How the fake sclang answers each method: from the params of the request. */
type Answers = {
  [M in ServiceMethod]?: (
    params: AllMethods[M]["params"] | undefined,
  ) => Promise<AllMethods[M]["result"]>;
};

/**
 * A SclangService that answers from `answers`, and gives the test the notifications of sclang. It is ready until the
 * test calls `setReady(false)`.
 */
function fakeService(answers: Answers) {
  const calls: Call[] = [];
  const readyListeners = new Listeners<boolean>();
  let ready = true;
  const listeners: {
    [N in NotificationMethod]: Listeners<NotificationParams<N>>;
  } = {
    evalResult: new Listeners(),
    changed: new Listeners(),
    envChanged: new Listeners(),
    lsp: new Listeners(),
    unreachable: new Listeners(),
  };
  const service: SclangService = {
    request: async <M extends ServiceMethod>(
      method: M,
      ...args: CallArgs<M>
    ): Promise<AllMethods[M]["result"]> => {
      calls.push({ method, params: args[0] });
      const answer = answers[method];
      if (!answer) {
        throw new Error(`the test answers no ${method}`);
      }
      return await answer(args[0]);
    },
    call: async () =>
      await Promise.reject(new Error("a control calls no API method")),
    on: (method, listener) => {
      const ofMethod: Listeners<NotificationParams<typeof method>> =
        listeners[method];
      return ofMethod.add(listener);
    },
    onOsc: () => () => undefined,
    onReady: (listener) => {
      listener(ready);
      return readyListeners.add(listener);
    },
  };
  /** Delivers the notification `changed` of sclang. */
  const changed = (subscription: string, ref: ObjectRef) => {
    act(() => {
      listeners.changed.emit({ subscription, ref });
    });
  };
  /** Reports that sclang answers, or that it stopped answering. */
  const setReady = (next: boolean) => {
    act(() => {
      ready = next;
      readyListeners.emit(next);
    });
  };
  return { service, calls, changed, setReady };
}

/** The answer of `roots`, whose `currentEnvironment` has the handle `handle`. */
function rootsWith(handle: number): AllMethods["roots"]["result"] {
  return [
    {
      name: "currentEnvironment",
      ref: {
        class: "Environment",
        string: "Environment[  ]",
        expandable: true,
        handle,
      },
    },
  ];
}

const NIL: ObjectRef = {
  class: "Nil",
  string: "nil",
  expandable: false,
  value: null,
};

const BUS: ObjectRef = {
  class: "Bus",
  string: "Bus(control, 0, 1, localhost)",
  expandable: true,
  handle: 3,
};

function float(value: number): ObjectRef {
  return { class: "Float", string: String(value), expandable: false, value };
}

/** Renders a knob from 0 to 1 over `service`, and returns the input of the knob, named after `variable`. */
function renderKnob(
  service: SclangService,
  props: KnobProps & { variable: string },
): HTMLInputElement {
  render(
    <SclangRpcProvider service={service}>
      <Knob minval={0} maxval={1} {...props} />
    </SclangRpcProvider>,
  );
  const input = screen.getByRole("slider", { name: props.variable });
  assert.ok(input instanceof HTMLInputElement);
  return input;
}

test("follows a variable declared after the widget mounts", async () => {
  const sclang = fakeService({
    roots: async () => await Promise.resolve(rootsWith(1)),
    subscribe: async () =>
      await Promise.resolve({ subscription: "1", ref: NIL }),
  });
  const knob = renderKnob(sclang.service, { variable: "cutoff" });
  await screen.findByText("~cutoff is nil");
  assert.equal(knob.disabled, true);
  sclang.changed("1", float(0.25));
  await waitFor(() => {
    assert.equal(knob.disabled, false);
    assert.equal(knob.getAttribute("aria-valuetext"), "0.25");
  });
});

/** Answers `subscribe` with a Bus in ~freq, as subscription 1, and its getSynchronous as subscription 2. */
async function busAnswer(
  params: AllMethods["subscribe"]["params"] | undefined,
): Promise<AllMethods["subscribe"]["result"]> {
  return await Promise.resolve(
    params?.selector === "getSynchronous"
      ? { subscription: "2", ref: float(0.25) }
      : { subscription: "1", ref: BUS },
  );
}

test("reads a Bus with getSynchronous", async () => {
  const sclang = fakeService({
    roots: async () => await Promise.resolve(rootsWith(1)),
    subscribe: busAnswer,
  });
  const knob = renderKnob(sclang.service, { variable: "freq" });
  await waitFor(() => {
    assert.equal(knob.getAttribute("aria-valuetext"), "0.25");
  });
  sclang.changed("2", float(0.5));
  await waitFor(() => {
    assert.equal(knob.getAttribute("aria-valuetext"), "0.5");
  });
});

test("goes back to the number when a number replaces the Bus", async () => {
  const sclang = fakeService({
    roots: async () => await Promise.resolve(rootsWith(1)),
    subscribe: busAnswer,
    unsubscribe: async () => await Promise.resolve({ removed: true }),
  });
  const knob = renderKnob(sclang.service, { variable: "freq" });
  await waitFor(() => {
    assert.equal(knob.getAttribute("aria-valuetext"), "0.25");
  });
  sclang.changed("1", float(0.75));
  // The check of getSynchronous that runs before its unsubscribe: a Float does not respond to it.
  sclang.changed("2", NIL);
  await waitFor(() => {
    assert.equal(knob.getAttribute("aria-valuetext"), "0.75");
  });
  assert.equal(knob.disabled, false);
});

test("ends the subscription when the variable name changes", async () => {
  const sclang = fakeService({
    roots: async () => await Promise.resolve(rootsWith(1)),
    subscribe: async (params) =>
      await Promise.resolve({
        subscription: `of ${params?.target.env ?? "no variable"}`,
        ref: float(0.5),
      }),
    unsubscribe: async () => await Promise.resolve({ removed: true }),
  });
  const view = render(
    <SclangRpcProvider service={sclang.service}>
      <Knob variable="a" minval={0} maxval={1} />
    </SclangRpcProvider>,
  );
  await waitFor(() => {
    assert.ok(sclang.calls.some(({ method }) => method === "subscribe"));
  });
  view.rerender(
    <SclangRpcProvider service={sclang.service}>
      <Knob variable="b" minval={0} maxval={1} />
    </SclangRpcProvider>,
  );
  await waitFor(() => {
    assert.ok(
      sclang.calls.some(
        ({ method, params }) =>
          method === "unsubscribe" &&
          JSON.stringify(params) === JSON.stringify({ subscription: "of a" }),
      ),
    );
  });
});

test("writes again after the handle of the environment is gone", async () => {
  const handles = [5, 9];
  const sclang = fakeService({
    roots: async () => await Promise.resolve(rootsWith(handles.shift() ?? 0)),
    subscribe: async () =>
      await Promise.resolve({ subscription: "1", ref: float(0.25) }),
    perform: async (params) => {
      if (params?.target.handle === 5) {
        throw new RpcError({ code: -32002, message: "no handle 5" });
      }
      return await Promise.resolve(float(0.5));
    },
  });
  const knob = renderKnob(sclang.service, { variable: "cutoff" });
  await waitFor(() => {
    assert.equal(knob.disabled, false);
  });
  fireEvent.input(knob, { target: { value: "0.5" } });
  await waitFor(() => {
    const performs = sclang.calls.filter(({ method }) => method === "perform");
    assert.deepEqual(performs.at(-1)?.params, {
      target: { handle: 9 },
      selector: "put",
      args: [{ sym: "cutoff" }, { float: 0.5 }],
    });
  });
});

/** The ref of an object of sclang, with its handle. */
function objectRef(className: string, handle: number): ObjectRef {
  return {
    class: className,
    string: `a ${className}`,
    expandable: true,
    handle,
  };
}

/**
 * The answers of a sclang whose `Spec.specs` has no spec, and whose variable gives `variable()`. `Spec.guess` gives the
 * value of its arguments / 20 to that value * 20, exp.
 */
function guessing(variable: () => number): Answers {
  /** The value of each guess, by the handle of its spec. */
  const guesses = new Map<number, number>();
  return {
    roots: async () => await Promise.resolve(rootsWith(1)),
    subscribe: async () =>
      await Promise.resolve({ subscription: "1", ref: float(variable()) }),
    unsubscribe: async () => await Promise.resolve({ removed: true }),
    perform: async (params) => {
      const selector = params?.selector ?? "";
      switch (selector) {
        case "specs": {
          return await Promise.resolve(objectRef("IdentityDictionary", 10));
        }
        case "at": {
          return await Promise.resolve(NIL);
        }
        case "guess": {
          const handle = 20 + guesses.size;
          guesses.set(handle, params?.args?.at(1)?.float ?? NaN);
          return await Promise.resolve(objectRef("ControlSpec", handle));
        }
        default: {
          throw new Error(`the test answers no ${selector}`);
        }
      }
    },
    inspect: async (params) => {
      const handle = params?.target.handle ?? 0;
      const value = guesses.get(handle) ?? NaN;
      return await Promise.resolve({
        ...objectRef("ControlSpec", handle),
        offset: 0,
        total: 5,
        children: [
          { key: "minval", ref: float(value / 20) },
          { key: "maxval", ref: float(value * 20) },
          { key: "warp", ref: objectRef("ExponentialWarp", 30) },
          { key: "step", ref: float(0) },
          {
            key: "units",
            ref: {
              class: "Symbol",
              string: "guess",
              expandable: false,
              value: "guess",
            },
          },
        ],
      });
    },
  };
}

/** Mounts a knob on ~cutoff without a range, and gives its input once it takes input. */
async function mountCutoff(service: SclangService): Promise<HTMLInputElement> {
  render(
    <SclangRpcProvider service={service}>
      <Knob variable="cutoff" />
    </SclangRpcProvider>,
  );
  const input = screen.getByRole("slider", { name: "cutoff" });
  assert.ok(input instanceof HTMLInputElement);
  await waitFor(() => {
    assert.equal(input.disabled, false);
  });
  return input;
}

test("a knob that mounts again keeps the range of its first guess", async () => {
  let cutoff = 800;
  const sclang = fakeService(guessing(() => cutoff));
  const first = await mountCutoff(sclang.service);
  assert.equal(first.value, "0.5");
  cleanup();
  // The user turned the knob to the top of its guess, then switched to the edit mode and back.
  cutoff = 16_000;
  const again = await mountCutoff(sclang.service);
  assert.equal(again.value, "1");
});

test("looks its spec up again after sclang connects again", async () => {
  let cutoff = 800;
  const sclang = fakeService(guessing(() => cutoff));
  const knob = await mountCutoff(sclang.service);
  assert.equal(knob.value, "0.5");
  // sclang recompiles, and the user runs ~cutoff = 5000.
  sclang.setReady(false);
  cutoff = 5000;
  sclang.setReady(true);
  // 5000 is the middle of its own guess, 250 to 100000, and at 0.806 of the first one, 40 to 16000.
  await waitFor(() => {
    assert.equal(knob.value, "0.5");
    assert.equal(knob.getAttribute("aria-valuetext"), "5000");
  });
});

test("follows a Bus again after a failed getSynchronous", async () => {
  let failures = 1;
  const sclang = fakeService({
    roots: async () => await Promise.resolve(rootsWith(1)),
    subscribe: async (params) => {
      if (params?.selector !== "getSynchronous") {
        return await Promise.resolve({ subscription: "1", ref: BUS });
      }
      if (failures > 0) {
        failures -= 1;
        throw new RpcError({
          code: -32000,
          message: "Bus-getSynchronous only works for control-rate busses",
        });
      }
      return await Promise.resolve({ subscription: "2", ref: float(0.25) });
    },
  });
  const knob = renderKnob(sclang.service, { variable: "freq" });
  await screen.findByText(/cannot follow ~freq.getSynchronous/u);
  // The user puts a control Bus in ~freq.
  sclang.changed("1", { ...BUS, handle: 4 });
  await waitFor(() => {
    assert.equal(knob.disabled, false);
    assert.equal(knob.getAttribute("aria-valuetext"), "0.25");
  });
  const follows = sclang.calls.filter(
    ({ method, params }) =>
      method === "subscribe" &&
      JSON.stringify(params).includes("getSynchronous"),
  );
  assert.equal(follows.length, 2);
});
