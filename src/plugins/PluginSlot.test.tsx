import { afterEach, test } from "@rstest/core";
import { cleanup, render, screen } from "@testing-library/react";

import { PluginSlot } from "./PluginSlot.tsx";

import type { LoadedPlugin } from "./load.ts";
import type { ComponentType, ReactElement } from "react";
import type { Widget } from "sclang-rpc-bridge/plugin";

afterEach(() => {
  cleanup();
});

/** A widget of the panel whose component is `component`. */
function widget(id: string, component: ComponentType): Widget {
  return {
    id,
    slot: "panel",
    title: id,
    load: async () => await Promise.resolve({ default: component }),
  };
}

/** The plugin `a`, with `widgets`. */
function plugin(widgets: Widget[]): LoadedPlugin {
  return {
    entry: { id: "a", url: "http://127.0.0.1:57131/plugins/a/" },
    definition: { id: "a", widgets },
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
      plugins={[plugin([widget("a.broken", Broken), widget("a.fine", Fine)])]}
    />,
  );
  await screen.findByRole("alert");
  await screen.findByRole("button");
});

test("a new render of the slot keeps its widgets on screen", async () => {
  const plugins = [plugin([widget("a.fine", Fine)])];
  const { rerender } = render(<PluginSlot slot="panel" plugins={plugins} />);
  await screen.findByRole("button");
  rerender(<PluginSlot slot="panel" plugins={[...plugins]} />);
  screen.getByRole("button");
});
