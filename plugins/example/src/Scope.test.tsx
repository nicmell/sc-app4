import assert from "node:assert/strict";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, test } from "rstack/test";
import { SclangRpcProvider } from "sclang-rpc/react";

import Scope from "./Scope.tsx";

import type { Json, SclangService } from "sclang-rpc";

afterEach(() => {
  cleanup();
});

/** The answer of example.scope that opens the scope of the widget. */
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

/** Renders the widget of the scope over `service`, and returns its box of the index once it shows `opened`. */
async function renderScope(service: SclangService): Promise<HTMLInputElement> {
  render(
    <SclangRpcProvider service={service}>
      <Scope />
    </SclangRpcProvider>,
  );
  const index = await screen.findByDisplayValue(String(opened.index));
  assert.ok(index instanceof HTMLInputElement);
  return index;
}

test("a widget that unmounts before example.scope answers sends example.unscope for that scope", async () => {
  let open: (answer: Json) => void = () => undefined;
  const { service, calls } = fakeService(async ({ method }) => {
    if (method === "example.scope") {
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
      method: "example.unscope",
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
  fireEvent.change(index, { target: { value: "9999" } });
  fireEvent.keyDown(index, { key: "Enter" });
  await waitFor(() => {
    assert.equal(index.value, "4");
  });
});
