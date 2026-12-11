import { ELEMENTS } from "./elements/elements.ts";
import { LAYOUT_VERSION, newId } from "./model.ts";

import type { LoadedPlugin } from "../plugins/load.ts";
import type { NodeType, Registry } from "./LayoutView.tsx";
import type { LayoutData, LayoutNode } from "./model.ts";

/** The types of nodes: the elements of the app, then each widget of `plugins` as `<plugin id>/<widget id>`. */
export function registryOf(plugins: readonly LoadedPlugin[]): Registry {
  const registry = new Map<string, NodeType>(Object.entries(ELEMENTS));
  for (const plugin of plugins) {
    for (const [id, widget] of Object.entries(plugin.widgets)) {
      registry.set(`${plugin.entry.id}/${id}`, { ...widget, kind: "widget" });
    }
  }
  return registry;
}

/** The layout without a file: each widget of `registry` once, in a column, with a copy of its default props. */
export function defaultLayout(registry: Registry): LayoutData {
  const content = [...registry].flatMap(([type, entry]): LayoutNode[] =>
    entry.kind === "widget"
      ? [
          {
            type,
            props: { ...structuredClone(entry.defaultProps), id: newId() },
          },
        ]
      : [],
  );
  return { version: LAYOUT_VERSION, root: { props: {} }, content };
}
