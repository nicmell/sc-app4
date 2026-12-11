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

/** A SclangService that is ready, answers from `answers`, and gives the test the notifications of sclang. */
function fakeService(answers: Answers) {
  const calls: Call[] = [];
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
      listener(true);
      return () => undefined;
    },
  };
  /** Delivers the notification `changed` of sclang. */
  const changed = (subscription: string, ref: ObjectRef) => {
    act(() => {
      listeners.changed.emit({ subscription, ref });
    });
  };
  return { service, calls, changed };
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

/** Renders a knob over `service`, and returns the input of the knob, named after `variable`. */
function renderKnob(
  service: SclangService,
  props: KnobProps & { variable: string },
): HTMLInputElement {
  render(
    <SclangRpcProvider service={service}>
      <Knob {...props} />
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
      <Knob variable="a" />
    </SclangRpcProvider>,
  );
  await waitFor(() => {
    assert.ok(sclang.calls.some(({ method }) => method === "subscribe"));
  });
  view.rerender(
    <SclangRpcProvider service={sclang.service}>
      <Knob variable="b" />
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
