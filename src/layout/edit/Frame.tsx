import { useDraggable } from "@dnd-kit/react";
import { useContext, useMemo } from "react";
import { Button, SelectionFrame } from "ui-components";

import { slotsOf } from "../model.ts";

import { AncestorsContext, useEdit } from "./edit-context.ts";

import type { FrameProps } from "../LayoutView.tsx";
import type { DragData } from "./drop.ts";
import type { ReactElement } from "react";

/** The frame of a node in the edit mode: a press selects the node, and a drag moves it. The content of a widget is inert. */
export function EditFrame({ node, children }: FrameProps): ReactElement {
  const { registry, selected, select, remove } = useEdit();
  const ancestors = useContext(AncestorsContext);
  const { id } = node.props;
  const title = registry.get(node.type)?.title ?? node.type;
  const data = useMemo(
    (): DragData => ({ kind: "node", id, title }),
    [id, title],
  );
  const { ref, isDragSource } = useDraggable({ id, data });
  const inside = useMemo(() => [...ancestors, id], [ancestors, id]);
  return (
    <SelectionFrame
      ref={ref}
      className="layout-frame"
      selected={selected === id}
      label={title}
      data-dragging={isDragSource ? "true" : undefined}
      action={
        <Button
          size="xs"
          variant="secondary"
          onClick={() => {
            remove(id);
          }}
        >
          Delete
        </Button>
      }
      onPointerDown={(event) => {
        event.stopPropagation();
        select(id);
      }}
    >
      <AncestorsContext value={inside}>
        {slotsOf(node.type).length > 0 ? children : <div inert>{children}</div>}
      </AncestorsContext>
    </SelectionFrame>
  );
}
