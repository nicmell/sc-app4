import assert from "node:assert/strict";

import { afterEach, test } from "@rstest/core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { SclangRpcProvider } from "sclang-rpc/react";

import { find } from "../model.ts";
import { registryOf } from "../registry.ts";

import { Inspector } from "./Inspector.tsx";

import type { Registry } from "../LayoutView.tsx";
import type { LayoutData, LayoutNode, NodeProps } from "../model.ts";
import type { ReactElement } from "react";
import type {
  AllMethods,
  CallArgs,
  ServiceMethod,
  SclangService,
} from "sclang-rpc";
import type { WidgetField } from "sclang-rpc-cli/plugin";

afterEach(() => {
  cleanup();
});

/** The answers of a sclang whose `currentEnvironment` holds no variable. */
const answers: { [M in ServiceMethod]?: AllMethods[M]["result"] } = {
  roots: [
    {
      name: "currentEnvironment",
      ref: {
        class: "Environment",
        string: "Environment[]",
        expandable: false,
        handle: 1,
      },
    },
  ],
  inspect: {
    class: "Environment",
    string: "Environment[]",
    expandable: false,
    handle: 1,
    offset: 0,
    total: 0,
    children: [],
  },
};

/** A SclangService that is ready, and answers from `answers`. */
const service: SclangService = {
  request: async <M extends ServiceMethod>(
    method: M,
    ..._args: CallArgs<M>
  ): Promise<AllMethods[M]["result"]> => {
    const result = answers[method];
    if (result === undefined) {
      throw new Error(`the test answers no ${method}`);
    }
    return await Promise.resolve(result);
  },
  call: async () =>
    await Promise.reject(new Error("the inspector calls no API")),
  on: () => () => undefined,
  onOsc: () => () => undefined,
  onReady: (listener) => {
    listener(true);
    return () => undefined;
  },
};

/** Resolves once the promises that wait now have run, and the timers of 0 ms too. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

function Nothing(): null {
  return null;
}

/** The elements, and the widget `a/widget`, whose fields are `fields`. */
function registryWith(fields: Record<string, WidgetField>): Registry {
  return registryOf([
    {
      entry: { id: "a", url: "http://127.0.0.1:57131/plugins/a/" },
      widgets: {
        widget: {
          title: "Widget",
          fields,
          defaultProps: {},
          component: async () => await Promise.resolve({ default: Nothing }),
        },
      },
    },
  ]);
}

/** A layout whose root holds `content`. */
function layout(content: LayoutNode[]): LayoutData {
  return { version: 1, root: { props: {} }, content };
}

/** Renders the inspector of the node `selected` of `data`, which applies each change. Gives the latest layout. */
function renderInspector(
  data: LayoutData,
  registry: Registry,
  selected: string,
): () => LayoutData {
  let latest = data;
  function Harness(): ReactElement {
    const [current, setCurrent] = useState(data);
    return (
      <SclangRpcProvider service={service}>
        <Inspector
          data={current}
          registry={registry}
          selected={selected}
          onChange={(next) => {
            latest = next;
            setCurrent(next);
          }}
          onRemove={() => undefined}
        />
      </SclangRpcProvider>
    );
  }
  render(<Harness />);
  return () => latest;
}

function propsOf(data: LayoutData, id: string): NodeProps | undefined {
  return find(data, id)?.node.props;
}

function inputNamed(name: string): HTMLInputElement {
  const input = screen.getByLabelText(name);
  assert.ok(input instanceof HTMLInputElement);
  return input;
}

test("the layout group shows the spans under a Grid and grow under a Flex", () => {
  const data = layout([
    {
      type: "Grid",
      props: {
        id: "grid",
        items: [{ type: "a/widget", props: { id: "in-grid" } }],
      },
    },
    {
      type: "Flex",
      props: {
        id: "flex",
        items: [{ type: "a/widget", props: { id: "in-flex" } }],
      },
    },
  ]);
  const registry = registryWith({});
  renderInspector(data, registry, "in-grid");
  inputNamed("Grid columns");
  inputNamed("Grid rows");
  assert.equal(screen.queryByRole("group", { name: "Flex grow" }), null);
  cleanup();
  renderInspector(data, registry, "in-flex");
  screen.getByRole("group", { name: "Flex grow" });
  assert.equal(screen.queryByLabelText("Grid columns"), null);
  assert.equal(screen.queryByLabelText("Grid rows"), null);
});

test("the variable field keeps a name that sclang does not declare", async () => {
  const latest = renderInspector(
    layout([{ type: "a/widget", props: { id: "knob", variable: "cutoff" } }]),
    registryWith({ variable: { type: "variable" } }),
    "knob",
  );
  const input = inputNamed("variable");
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  await settle();
  fireEvent.blur(input);
  await settle();
  assert.equal(input.value, "cutoff");
  assert.equal(propsOf(latest(), "knob")?.["variable"], "cutoff");
  fireEvent.change(input, { target: { value: "gain" } });
  await settle();
  fireEvent.blur(input);
  await settle();
  assert.equal(input.value, "gain");
  assert.equal(propsOf(latest(), "knob")?.["variable"], "gain");
});

test("an empty number field keeps the last valid value", () => {
  const latest = renderInspector(
    layout([{ type: "Grid", props: { id: "grid", numColumns: 2, items: [] } }]),
    registryWith({}),
    "grid",
  );
  const columns = inputNamed("Columns");
  fireEvent.change(columns, { target: { value: "5" } });
  fireEvent.change(columns, { target: { value: "" } });
  fireEvent.blur(columns);
  assert.equal(propsOf(latest(), "grid")?.["numColumns"], 5);
  assert.equal(columns.value, "5");
});

test("clearing an optional number field gives null", () => {
  const latest = renderInspector(
    layout([{ type: "a/widget", props: { id: "knob", minval: 20 } }]),
    registryWith({ minval: { type: "number", optional: true } }),
    "knob",
  );
  fireEvent.change(inputNamed("minval"), { target: { value: "" } });
  assert.equal(propsOf(latest(), "knob")?.["minval"], null);
});

test("a radio field with the options true and false gives a boolean", () => {
  const latest = renderInspector(
    layout([{ type: "a/widget", props: { id: "switch", on: true } }]),
    registryWith({
      on: {
        type: "radio",
        label: "Power",
        options: [
          { label: "Off", value: false },
          { label: "On", value: true },
        ],
      },
    }),
    "switch",
  );
  fireEvent.click(screen.getByRole("button", { name: "Off" }));
  assert.equal(propsOf(latest(), "switch")?.["on"], false);
  fireEvent.click(screen.getByRole("button", { name: "On" }));
  assert.equal(propsOf(latest(), "switch")?.["on"], true);
});
