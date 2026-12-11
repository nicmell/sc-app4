import { createContext, useContext } from "react";

import type { Registry } from "../LayoutView.tsx";
import type { Zone } from "../model.ts";
import type { CSSProperties } from "react";

/** What the frames of the edit mode share: the types of the nodes, and the selection. */
export interface EditState {
  readonly registry: Registry;
  /** The id of the selected node, or null. */
  readonly selected: string | null;
  readonly select: (id: string) => void;
  /** Removes the node `id`, with its children. */
  readonly remove: (id: string) => void;
}

export const EditContext = createContext<EditState | null>(null);

/** The state of the edit view. Throws outside it. */
export function useEdit(): EditState {
  const state = useContext(EditContext);
  if (!state) {
    throw new Error("a part of the edit mode renders outside the edit view");
  }
  return state;
}

/** The ids of the nodes that hold a zone or a frame, from the root down. */
export const AncestorsContext = createContext<readonly string[]>([]);

/** The insertion line of the drag that runs: the zone of the drop, the index there, and where the line shows. */
export interface Line {
  readonly zone: string;
  readonly index: number;
  readonly style: CSSProperties;
}

export const LineContext = createContext<Line | null>(null);

/** The id of the droppable of `zone`. */
export function zoneKey(zone: Zone): string {
  return JSON.stringify([zone.parent, zone.slot]);
}
