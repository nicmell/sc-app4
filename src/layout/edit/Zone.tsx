import { pointerIntersection } from "@dnd-kit/collision";
import { useDroppable } from "@dnd-kit/react";
import { useCallback, useContext } from "react";
import { DropZone, InsertionLine } from "ui-components";

import { AncestorsContext, LineContext, zoneKey } from "./edit-context.ts";

import type { ZoneProps } from "../LayoutView.tsx";
import type { ReactElement } from "react";

/** The zone of a slot in the edit mode: it takes the drops of every node but the nodes that hold it. */
export function EditZone({
  zone,
  style,
  empty,
  children,
}: ZoneProps): ReactElement {
  const ancestors = useContext(AncestorsContext);
  const line = useContext(LineContext);
  const key = zoneKey(zone);
  const accept = useCallback(
    (source: { readonly id: string | number }) =>
      !ancestors.includes(String(source.id)),
    [ancestors],
  );
  const { ref, isDropTarget } = useDroppable({
    id: key,
    data: { zone },
    collisionDetector: pointerIntersection,
    collisionPriority: ancestors.length,
    accept,
  });
  return (
    <DropZone
      ref={ref}
      className="layout-zone"
      style={style}
      data-zone={key}
      active={isDropTarget}
      empty={empty}
      hint="Drop here"
    >
      {children}
      {line?.zone === key ? <InsertionLine style={line.style} /> : null}
    </DropZone>
  );
}
