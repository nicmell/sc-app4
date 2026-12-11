import { invoke, isTauri } from "@tauri-apps/api/core";
import { errorMessage } from "sclang-rpc";

import { parseLayout } from "./model.ts";

import type { LayoutData } from "./model.ts";

/** A file of the store, next to config.json: `layout.json` or `snippet.scd`. */
export type StoreFile = "layout" | "snippet";

/** The delay of a saver of the page, in milliseconds. */
export const SAVE_DELAY = 300;

/** The text of `file`, or null for a missing file and outside Tauri. */
export async function loadStore(file: StoreFile): Promise<string | null> {
  if (!isTauri()) {
    return null;
  }
  return await invoke<string | null>("load_store", { file });
}

/** Writes `text` to `file`. Outside Tauri it does nothing. */
export async function saveStore(file: StoreFile, text: string): Promise<void> {
  if (!isTauri()) {
    return;
  }
  await invoke("save_store", { file, text });
}

/** Renames `file` to its copy set aside, such as `layout.invalid.json`. Outside Tauri it does nothing. */
export async function setStoreAside(file: StoreFile): Promise<void> {
  if (!isTauri()) {
    return;
  }
  await invoke("set_store_aside", { file });
}

/** Saves the texts of a file, one write at a time. */
export interface Saver {
  /** Keeps `text` as the next text to write, in place of a text that waits, and writes it after the delay. */
  save: (text: string) => void;
  /** Writes the text that waits now, and resolves once no text waits and no write runs. */
  flush: () => Promise<void>;
}

/**
 * A saver over `write`, which writes each text `delay` ms after its save, unless a later save replaced it. `write`
 * reports its own failures and never rejects: the timer of a save has no caller to reject.
 */
export function createSaver(
  write: (text: string) => Promise<void>,
  delay: number,
): Saver {
  let waiting: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  const drain = async () => {
    while (waiting !== undefined) {
      const text = waiting;
      waiting = undefined;
      await write(text);
    }
  };

  const run = async () => {
    try {
      await drain();
    } finally {
      running = undefined;
    }
  };

  const flush = async () => {
    clearTimeout(timer);
    timer = undefined;
    running ??= run();
    await running;
  };

  return {
    save: (text) => {
      waiting = text;
      timer ??= setTimeout(() => {
        void flush();
      }, delay);
    },
    flush,
  };
}

/** The layout of the store: null without a file and for a file set aside, with the error that set it aside. */
export interface StoredLayout {
  layout: LayoutData | null;
  error?: string;
}

/** Reads the layout with `load`. A text that does not parse goes aside with `setAside` before the layout resolves. */
export async function loadLayout(io: {
  load: () => Promise<string | null>;
  setAside: () => Promise<void>;
}): Promise<StoredLayout> {
  const text = await io.load();
  if (text === null) {
    return { layout: null };
  }
  try {
    return { layout: parseLayout(text) };
  } catch (error) {
    await io.setAside();
    return {
      layout: null,
      error: `layout.json did not parse, and is now layout.invalid.json: ${errorMessage(error)}`,
    };
  }
}
