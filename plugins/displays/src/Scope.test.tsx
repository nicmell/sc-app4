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
import { SclangRpcProvider } from "sclang-rpc/react";

import Scope from "./Scope.tsx";

import type { ScopeProps } from "./Scope.tsx";
import type { Json, SclangService } from "sclang-rpc";

afterEach(() => {
  cleanup();
});

/** The answer of displays.scope that opens the scope of the widget. */
const opened = {
  scope: "7",
  numChannels: 2,
  index: 4,
  bufsize: 4096,
  cycle: 1024,
  rate: "audio",
};

interface Call {
  method: string;
  params: unknown;
}

/** A SclangService that is ready, and gives each call of the widget to `answer`. */
function fakeService(answer: (call: Call) => Promise<Json>) {
  const calls: Call[] = [];
  const service: SclangService = {
    request: async () =>
      await Promise.reject(new Error("the scope sends no request")),
    call: async (method, params) => {
      const call = { method, params };
      calls.push(call);
      return await answer(call);
    },
    on: () => () => undefined,
    onOsc: () => () => undefined,
    onReady: (listener) => {
      listener(true);
      return () => undefined;
    },
  };
  return { service, calls };
}

/** Dispatches a wheel event with `metaKey` on `target`. */
function metaWheel(target: Element, deltaY: number): void {
  const event = new WheelEvent("wheel", {
    deltaY,
    bubbles: true,
    cancelable: true,
  });
  // happy-dom 21 leaves the modifier keys out of a WheelEvent.
  Object.defineProperty(event, "metaKey", { value: true });
  fireEvent(target, event);
}

/** Renders the widget of the scope over `service`, and returns its box of the index once it shows `opened`. */
async function renderScope(service: SclangService): Promise<HTMLInputElement> {
  render(
    <SclangRpcProvider service={service}>
      <Scope />
    </SclangRpcProvider>,
  );
  const index = await screen.findByRole("textbox", { name: "index" });
  assert.ok(index instanceof HTMLInputElement);
  await waitFor(() => {
    assert.equal(index.value, String(opened.index));
  });
  return index;
}

test("a widget that unmounts before displays.scope answers sends displays.unscope for that scope", async () => {
  let open: (answer: Json) => void = () => undefined;
  const { service, calls } = fakeService(async ({ method }) => {
    if (method === "displays.scope") {
      return await new Promise<Json>((resolve) => {
        open = resolve;
      });
    }
    return { removed: true };
  });
  const { unmount } = render(
    <SclangRpcProvider service={service}>
      <Scope />
    </SclangRpcProvider>,
  );
  await waitFor(() => {
    assert.equal(calls.length, 1);
  });
  unmount();
  open(opened);
  await waitFor(() => {
    assert.deepEqual(calls.at(-1), {
      method: "displays.unscope",
      params: { scope: "7" },
    });
  });
});

test("an empty box sends nothing, and shows the value again", async () => {
  const { service, calls } = fakeService(
    async () => await Promise.resolve(opened),
  );
  const index = await renderScope(service);
  fireEvent.change(index, { target: { value: "" } });
  fireEvent.blur(index);
  assert.equal(index.value, "4");
  assert.equal(calls.length, 1);
});

test("a value that sclang clamps replaces the typed text", async () => {
  // sclang keeps the index that it had.
  const { service } = fakeService(async () => await Promise.resolve(opened));
  const index = await renderScope(service);
  act(() => {
    index.focus();
  });
  fireEvent.change(index, { target: { value: "9999" } });
  fireEvent.keyDown(index, { key: "Enter" });
  await waitFor(() => {
    assert.equal(index.value, "4");
  });
});

test("mod with the wheel over the scope calls displays.scope with a shorter cycle, down to 64 frames", async () => {
  const { service, calls } = fakeService(
    async () => await Promise.resolve(opened),
  );
  await renderScope(service);
  const canvas = document.querySelector("canvas");
  assert.ok(canvas);
  for (let turn = 0; turn < 40; turn++) {
    metaWheel(canvas, -50);
  }
  await waitFor(() => {
    assert.deepEqual(calls.at(-1), {
      method: "displays.scope",
      params: { scope: "7", zoom: 16 },
    });
  });
});

test("the prop yZoom sets the start of the level bar", async () => {
  const { service } = fakeService(async () => await Promise.resolve(opened));
  /** The position of the level bar of a scope with `props`. */
  const levelOf = async (props: ScopeProps) => {
    render(
      <SclangRpcProvider service={service}>
        <Scope {...props} />
      </SclangRpcProvider>,
    );
    const bar = await screen.findByRole("slider", { name: "yZoom" });
    assert.ok(bar instanceof HTMLInputElement);
    const position = Number(bar.value);
    cleanup();
    return position;
  };
  assert.ok((await levelOf({ yZoom: 4 })) > (await levelOf({})));
});
