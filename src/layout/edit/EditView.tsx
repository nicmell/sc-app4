import { DragDropProvider, DragOverlay, PointerSensor } from "@dnd-kit/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isRecord } from "sclang-rpc";
import {
  Button,
  PaletteItem,
  ScrollArea,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "ui-components";

import { LayoutPartsContext, LayoutView } from "../LayoutView.tsx";
import { find, newNode, remove as removeNode } from "../model.ts";

import { applyDrop, isDragData } from "./drop.ts";
import { EditContext, LineContext } from "./edit-context.ts";
import { EditFrame } from "./Frame.tsx";
import { insertionIndex } from "./insertion.ts";
import { Palette } from "./Palette.tsx";
import { EditZone } from "./Zone.tsx";

import type { LayoutParts, Registry } from "../LayoutView.tsx";
import type { LayoutData, Zone } from "../model.ts";
import type { EditState, Line } from "./edit-context.ts";
import type { Box, Flow, Point } from "./insertion.ts";
import type { CSSProperties, ReactElement } from "react";

const PARTS: LayoutParts = { Zone: EditZone, Frame: EditFrame };

/** The sensors of the edit mode: the pointer only, with no drag by the keyboard. */
const SENSORS = [PointerSensor];

/** The thickness of the insertion line, in px. */
const LINE = 2;

/** A droppable of dnd-kit, as the edit view reads it. */
interface Target {
  readonly id: string | number;
  readonly element: Element | undefined;
  readonly data: Readonly<Record<string, unknown>>;
}

/** Where a drop lands: its zone and its index there, and the insertion line, which an empty zone does not show. */
interface Place {
  readonly zone: Zone;
  readonly index: number;
  readonly line: Line | null;
}

function isZone(value: unknown): value is Zone {
  return (
    isRecord(value) &&
    (value["parent"] === null || typeof value["parent"] === "string") &&
    typeof value["slot"] === "string"
  );
}

/** How `element`, a zone, places its nodes, from its computed style. */
function flowOf(element: Element): Flow {
  const { display, flexDirection } = getComputedStyle(element);
  if (display === "grid") {
    return "grid";
  }
  return display === "flex" && flexDirection.startsWith("row")
    ? "row"
    : "column";
}

/**
 * Where the line goes on one axis: between `end`, the far edge of the node before it, and `start`, the near edge of
 * the node after it, or next to the one of them that exists, else past `origin`.
 */
function between(
  end: number | undefined,
  start: number | undefined,
  origin: number,
): number {
  if (end !== undefined && start !== undefined) {
    return (end + start) / 2;
  }
  return start === undefined ? (end ?? origin) + LINE : start - LINE;
}

/** Where the line of `index` goes in `element`, a zone whose nodes have the boxes `boxes`, one at least. */
function lineStyle(
  element: Element,
  boxes: readonly Box[],
  index: number,
  flow: Flow,
): CSSProperties {
  const zone = element.getBoundingClientRect();
  const left = zone.left + element.clientLeft;
  const top = zone.top + element.clientTop;
  const before = boxes[index - 1];
  const after = boxes[index];
  if (flow === "column") {
    const y = between(before?.bottom, after?.top, top);
    return { left: LINE, right: LINE, top: y - top - LINE / 2, height: LINE };
  }
  const box = after ?? before;
  if (!box) {
    return {};
  }
  const sameRow =
    before !== undefined &&
    after !== undefined &&
    before.top < after.bottom &&
    after.top < before.bottom;
  const x = between(
    sameRow || after === undefined ? before?.right : undefined,
    after?.left,
    left,
  );
  return {
    left: x - left - LINE / 2,
    top: box.top - top,
    width: LINE,
    height: box.bottom - box.top,
  };
}

/** Where a drop at `pointer` on `target` lands, or null outside every zone. */
function placeOf(target: Target | null, pointer: Point): Place | null {
  const element = target?.element;
  const zone = target?.data["zone"];
  if (!target || !element || !isZone(zone)) {
    return null;
  }
  const boxes = [...element.querySelectorAll(":scope > [data-node]")].map(
    (node) => node.getBoundingClientRect(),
  );
  const flow = flowOf(element);
  const index = insertionIndex(boxes, pointer, flow);
  const line =
    boxes.length === 0
      ? null
      : {
          zone: String(target.id),
          index,
          style: lineStyle(element, boxes, index, flow),
        };
  return { zone, index, line };
}

/** Whether `target` is a field that takes text, where Delete and Backspace edit the text. */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** The Configure tab: the title, the type and the Delete button of the selected node. */
function Configure({
  data,
  registry,
  selected,
  remove,
}: {
  readonly data: LayoutData;
  readonly registry: Registry;
  readonly selected: string | null;
  readonly remove: (id: string) => void;
}): ReactElement {
  const node = selected === null ? undefined : find(data, selected)?.node;
  if (!node) {
    return (
      <p className="layout-hint">
        Select an element of the layout to configure it.
      </p>
    );
  }
  const { id } = node.props;
  return (
    <div className="layout-configure">
      <p className="layout-configure-title">
        {registry.get(node.type)?.title ?? node.type}
      </p>
      <p className="layout-configure-type">{node.type}</p>
      <Button
        variant="destructive"
        size="sm"
        onClick={() => {
          remove(id);
        }}
      >
        Delete
      </Button>
    </div>
  );
}

/**
 * The edit mode: the side column, with the palette and the configuration of the selected node, beside the layout,
 * whose zones take drops and whose frames select and move their nodes.
 */
export function EditView({
  data,
  registry,
  selected,
  onSelect,
  onChange,
}: {
  readonly data: LayoutData;
  readonly registry: Registry;
  readonly selected: string | null;
  readonly onSelect: (id: string | null) => void;
  /** Takes a change of the layout by the user. */
  readonly onChange: (data: LayoutData) => void;
}): ReactElement {
  const [line, setLine] = useState<Line | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const remove = useCallback(
    (id: string) => {
      onSelect(null);
      onChange(removeNode(data, id));
    },
    [data, onChange, onSelect],
  );
  const edit = useMemo(
    (): EditState => ({ registry, selected, select: onSelect, remove }),
    [registry, selected, onSelect, remove],
  );
  const view = useMemo(
    () => <LayoutView data={data} registry={registry} />,
    [data, registry],
  );
  const palette = useMemo(() => <Palette registry={registry} />, [registry]);

  useEffect(() => {
    if (selected === null) {
      return undefined;
    }
    const id = selected;
    const onKey = (event: KeyboardEvent) => {
      const { target } = event;
      const inView =
        target === document.body ||
        (target instanceof Node && root.current?.contains(target) === true);
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        inView &&
        !typing(target)
      ) {
        event.preventDefault();
        remove(id);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [selected, remove]);

  /** Shows the insertion line of a drop at `pointer` on `target`. */
  const follow = (target: Target | null, pointer: Point) => {
    const next = placeOf(target, pointer)?.line ?? null;
    setLine((current) =>
      current?.zone === next?.zone && current?.index === next?.index
        ? current
        : next,
    );
  };

  return (
    <DragDropProvider
      sensors={SENSORS}
      onDragMove={(event, manager) => {
        follow(
          manager.dragOperation.target,
          event.to ?? manager.dragOperation.position.current,
        );
      }}
      onDragOver={(event, manager) => {
        follow(event.operation.target, manager.dragOperation.position.current);
      }}
      onDragEnd={(event) => {
        setLine(null);
        const { operation, canceled } = event;
        const source = operation.source?.data;
        if (!isDragData(source)) {
          return;
        }
        const place = placeOf(operation.target, operation.position.current);
        const next = applyDrop(data, {
          source:
            source.kind === "palette"
              ? { add: newNode(source.type, source.defaultProps) }
              : { move: source.id },
          target: place ? { zone: place.zone, index: place.index } : null,
          canceled,
        });
        if (next !== data) {
          onChange(next);
        }
      }}
    >
      <div ref={root} className="layout-edit">
        <Tabs defaultValue="palette" className="layout-side">
          <TabsList className="layout-side-tabs">
            <TabsTrigger value="palette">Palette</TabsTrigger>
            <TabsTrigger value="configure">Configure</TabsTrigger>
          </TabsList>
          <ScrollArea className="layout-side-scroll">
            <TabsContent value="palette">{palette}</TabsContent>
            <TabsContent value="configure">
              <Configure
                data={data}
                registry={registry}
                selected={selected}
                remove={remove}
              />
            </TabsContent>
          </ScrollArea>
        </Tabs>
        <div className="layout-canvas">
          <EditContext value={edit}>
            <LineContext value={line}>
              <LayoutPartsContext value={PARTS}>{view}</LayoutPartsContext>
            </LineContext>
          </EditContext>
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {(source) => (
          <PaletteItem className="layout-overlay">
            {isDragData(source.data) ? source.data.title : null}
          </PaletteItem>
        )}
      </DragOverlay>
    </DragDropProvider>
  );
}
