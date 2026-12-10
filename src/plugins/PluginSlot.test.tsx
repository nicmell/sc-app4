import { afterEach, test } from "@rstest/core";
import { cleanup, render, screen } from "@testing-library/react";

import { PluginSlot } from "./PluginSlot.tsx";

import type { LoadedPlugin } from "./load.ts";
import type { ComponentType, ReactElement } from "react";
import type { PluginConfig, Widget } from "sclang-rpc-cli/plugin";

afterEach(() => {
  cleanup();
});

/** A widget of the panel whose component is `component`. */
function widget(component: ComponentType): Widget {
  return {
    slot: "panel",
    title: component.name,
    component: async () => await Promise.resolve({ default: component }),
  };
}

/** The plugin `a`, with `widgets`. */
function plugin(widgets: PluginConfig["widgets"]): LoadedPlugin {
  return {
    entry: { id: "a", url: "http://127.0.0.1:57131/plugins/a/" },
    config: { id: "a", widgets },
  };
}

function Broken(): ReactElement {
  throw new Error("a broken widget");
}

function Fine(): ReactElement {
  return <button type="button">fine</button>;
}

test("a widget that throws while it renders shows its alert, and the other widgets of the slot render", async () => {
  render(
    <PluginSlot
      slot="panel"
      plugins={[plugin({ "a.broken": widget(Broken), "a.fine": widget(Fine) })]}
    />,
  );
  await screen.findByRole("alert");
  await screen.findByRole("button");
});

test("a new render of the slot keeps its widgets on screen", async () => {
  const plugins = [plugin({ "a.fine": widget(Fine) })];
  const { rerender } = render(<PluginSlot slot="panel" plugins={plugins} />);
  await screen.findByRole("button");
  rerender(<PluginSlot slot="panel" plugins={[...plugins]} />);
  screen.getByRole("button");
});
