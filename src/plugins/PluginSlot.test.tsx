import { afterEach, test } from "@rstest/core";
import { cleanup, render, screen } from "@testing-library/react";

import { PluginSlot } from "./PluginSlot.tsx";

import type { LoadedPlugin, LoadedWidget } from "./load.ts";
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

function Broken(): ReactElement {
  throw new Error("a broken widget");
}

function Fine(): ReactElement {
  return <button type="button">fine</button>;
}

function Label({ text }: { readonly text?: Json }): ReactElement {
  return <p>{typeof text === "string" ? text : null}</p>;
}

test("a widget that throws while it renders shows its alert, and the other widgets of the slot render", async () => {
  render(
    <PluginSlot
      plugins={[plugin({ "a.broken": widget(Broken), "a.fine": widget(Fine) })]}
    />,
  );
  await screen.findByRole("alert");
  await screen.findByRole("button");
});

test("a new render of the slot keeps its widgets on screen", async () => {
  const plugins = [plugin({ "a.fine": widget(Fine) })];
  const { rerender } = render(<PluginSlot plugins={plugins} />);
  await screen.findByRole("button");
  rerender(<PluginSlot plugins={[...plugins]} />);
  screen.getByRole("button");
});

test("a widget receives its default props", async () => {
  render(
    <PluginSlot
      plugins={[
        plugin({ "a.label": widget(Label, { text: "from the defaults" }) }),
      ]}
    />,
  );
  await screen.findByText("from the defaults");
});
