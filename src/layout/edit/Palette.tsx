import { useDraggable } from "@dnd-kit/react";
import { useMemo } from "react";
import { PaletteItem } from "ui-components";

import type { NodeType, Registry } from "../LayoutView.tsx";
import type { DragData } from "./drop.ts";
import type { ReactElement } from "react";

/** A group of the palette: the elements, or the widgets of one plugin. */
interface Group {
  readonly name: string;
  readonly types: [type: string, entry: NodeType][];
}

/** The groups of `registry`: the elements, then the widgets of each plugin, in the order of the registry. */
function groupsOf(registry: Registry): Group[] {
  const groups = new Map<string, Group>();
  for (const [type, entry] of registry) {
    const name =
      entry.kind === "element" ? "Elements" : (type.split("/")[0] ?? type);
    const group = groups.get(name) ?? { name, types: [] };
    group.types.push([type, entry]);
    groups.set(name, group);
  }
  return [...groups.values()];
}

/** An item of the palette, whose drag adds a node of `type`. */
function Item({
  type,
  entry,
}: {
  readonly type: string;
  readonly entry: NodeType;
}): ReactElement {
  const data = useMemo(
    (): DragData => ({
      kind: "palette",
      type,
      title: entry.title,
      defaultProps: entry.defaultProps,
    }),
    [type, entry],
  );
  const { ref } = useDraggable({ id: `palette:${type}`, data });
  return <PaletteItem ref={ref}>{entry.title}</PaletteItem>;
}

/** The palette: the elements, then one group for each plugin. */
export function Palette({
  registry,
}: {
  readonly registry: Registry;
}): ReactElement {
  return (
    <div className="layout-palette">
      {groupsOf(registry).map((group) => (
        <section
          key={group.name}
          className="layout-palette-group"
          aria-label={group.name}
        >
          <h4 className="layout-palette-title">{group.name}</h4>
          {group.types.map(([type, entry]) => (
            <Item key={type} type={type} entry={entry} />
          ))}
        </section>
      ))}
    </div>
  );
}
