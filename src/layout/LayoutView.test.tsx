import assert from "node:assert/strict";

import { afterEach, test } from "@rstest/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { LayoutView } from "./LayoutView.tsx";
import { parseLayout, remove, setProps } from "./model.ts";
import { defaultLayout, registryOf } from "./registry.ts";

import type { LoadedPlugin, LoadedWidget } from "../plugins/load.ts";
import type { LayoutData, LayoutNode } from "./model.ts";
import type { ComponentType, ReactElement } from "react";
import type { Json } from "sclang-rpc";

afterEach(() => {
  cleanup();
});

/** A widget whose component is `component`, with `defaultProps`. */
function widget(
  component: ComponentType<Record<string, Json>>,
  defaultProps: Record<string, Json> = {},
): LoadedWidget {
  return {
    title: component.name,
    fields: {},
    defaultProps,
    component: async () => await Promise.resolve({ default: component }),
  };
}

/** The plugin `a`, with `widgets`. */
function plugin(widgets: LoadedPlugin["widgets"]): LoadedPlugin {
  return {
    entry: { id: "a", url: "http://127.0.0.1:57131/plugins/a/" },
    widgets,
  };
}

/** A layout whose root holds `content`. */
function layout(content: LayoutNode[]): LayoutData {
  return { version: 1, root: { props: {} }, content };
}

function Broken(): ReactElement {
  throw new Error("a broken widget");
}

function Fine(): ReactElement {
  return <button type="button">fine</button>;
}

function Label({ text }: { readonly text?: Json }): ReactElement {
  return <p>{typeof text === "string" ? text : null}</p>;
}

function Counter({ name }: { readonly name?: Json }): ReactElement {
  const [count, setCount] = useState(0);
  return (
    <button
      type="button"
      onClick={() => {
        setCount(count + 1);
      }}
    >
      {`${typeof name === "string" ? name : ""} ${count}`}
    </button>
  );
}

function Fragile({ text }: { readonly text?: Json }): ReactElement {
  if (text === "throw") {
    throw new Error("a broken prop");
  }
  return <p>{typeof text === "string" ? text : null}</p>;
}

test("a widget that throws while it renders shows its alert, and the other widgets of the layout render", async () => {
  const registry = registryOf([
    plugin({ broken: widget(Broken), fine: widget(Fine) }),
  ]);
  render(<LayoutView data={defaultLayout(registry)} registry={registry} />);
  await screen.findByRole("alert");
  await screen.findByRole("button");
});

test("a new render of the layout keeps its widgets on screen", async () => {
  const plugins = [plugin({ fine: widget(Fine) })];
  const data = defaultLayout(registryOf(plugins));
  const { rerender } = render(
    <LayoutView data={data} registry={registryOf(plugins)} />,
  );
  await screen.findByRole("button");
  rerender(
    <LayoutView data={{ ...data }} registry={registryOf([...plugins])} />,
  );
  screen.getByRole("button");
});

test("a widget receives its default props", async () => {
  const registry = registryOf([
    plugin({ label: widget(Label, { text: "from the defaults" }) }),
  ]);
  render(<LayoutView data={defaultLayout(registry)} registry={registry} />);
  await screen.findByText("from the defaults");
});

test("a node of an unknown type keeps its data through a save", async () => {
  const text = JSON.stringify(
    layout([
      {
        type: "Section",
        props: {
          id: "section",
          title: "Filter",
          items: [
            {
              type: "gone/knob",
              props: { id: "knob", variable: "cutoff", layout: { grow: 1 } },
            },
          ],
        },
      },
    ]),
  );
  const data = parseLayout(text);
  render(<LayoutView data={data} registry={registryOf([])} />);
  await screen.findByText(/gone\/knob/u);
  assert.deepEqual(parseLayout(JSON.stringify(data)), parseLayout(text));
});

test("two nodes of the same widget render two instances", async () => {
  const registry = registryOf([plugin({ counter: widget(Counter) })]);
  const data = layout([
    { type: "a/counter", props: { id: "first", name: "first" } },
    { type: "a/counter", props: { id: "second", name: "second" } },
  ]);
  const { rerender } = render(<LayoutView data={data} registry={registry} />);
  fireEvent.click(await screen.findByText("second 0"));
  await screen.findByText("second 1");
  rerender(<LayoutView data={remove(data, "first")} registry={registry} />);
  await screen.findByText("second 1");
});

/** The element of the node `id`, which carries the style of its place. */
function nodeElement(id: string): HTMLElement {
  const element = document.querySelector(`[data-node="${id}"]`);
  assert.ok(element instanceof HTMLElement, `no node ${id}`);
  return element;
}

test("a child of a Flex with grow takes the free space", async () => {
  const registry = registryOf([plugin({ fine: widget(Fine) })]);
  const data = layout([
    {
      type: "Flex",
      props: {
        id: "flex",
        items: [
          { type: "a/fine", props: { id: "grows", layout: { grow: true } } },
          { type: "a/fine", props: { id: "stays" } },
        ],
      },
    },
  ]);
  render(<LayoutView data={data} registry={registry} />);
  await screen.findAllByRole("button");
  assert.equal(nodeElement("grows").style.flexGrow, "1");
  assert.equal(nodeElement("stays").style.flex, "");
});

test("a widget that threw renders again after its props change", async () => {
  const registry = registryOf([plugin({ fragile: widget(Fragile) })]);
  const data = layout([
    { type: "a/fragile", props: { id: "fragile", text: "throw" } },
  ]);
  const { rerender } = render(<LayoutView data={data} registry={registry} />);
  await screen.findByRole("alert");
  rerender(
    <LayoutView
      data={setProps(data, "fragile", { text: "fixed" })}
      registry={registry}
    />,
  );
  await screen.findByText("fixed");
});
