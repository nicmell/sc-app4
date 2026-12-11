import { invoke, isTauri } from "@tauri-apps/api/core";
import { errorMessage } from "sclang-rpc";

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

/** The names of each file of the store and of its copy set aside, for the messages of the page. */
const FILE_NAMES: Record<StoreFile, { file: string; aside: string }> = {
  layout: { file: "layout.json", aside: "layout.invalid.json" },
  snippet: { file: "snippet.scd", aside: "snippet.invalid.scd" },
};

/** How the page reaches a file of the store. `save` reports its own failures and never rejects. */
export interface StoreIo {
  load: () => Promise<string | null>;
  setAside: () => Promise<void>;
  save: (text: string) => Promise<void>;
}

/** A file of the store, as the page reads it once at its start. */
export interface Stored<T> {
  /** The content of the file: null without a file, and for a file that did not read or did not parse. */
  value: T | null;
  /** What went wrong with the file, for the page to show. */
  error?: string;
  /** The write of the file, or null when the page must not write it: the file could be neither read nor set aside. */
  write: ((text: string) => Promise<void>) | null;
}

/** Sets the file aside after `problem`, and answers what the page may do then. */
async function setAside(
  io: StoreIo,
  names: { file: string; aside: string },
  problem: string,
): Promise<Stored<never>> {
  try {
    await io.setAside();
  } catch (error) {
    return {
      value: null,
      error: `${problem}. It cannot go aside as ${names.aside} either, so the page does not save ${names.file} until the window loads again: ${errorMessage(error)}`,
      write: null,
    };
  }
  return {
    value: null,
    error: `${problem}. It is now ${names.aside}.`,
    write: io.save,
  };
}

/**
 * Reads the file `file` with `io`, and its content with `parse`. A file that does not read or does not parse goes aside
 * before the result resolves.
 */
export async function openStore<T>(
  file: StoreFile,
  io: StoreIo,
  parse: (text: string) => T,
): Promise<Stored<T>> {
  const names = FILE_NAMES[file];
  let text: string | null;
  try {
    text = await io.load();
  } catch (error) {
    return await setAside(
      io,
      names,
      `${names.file} cannot be read: ${errorMessage(error)}`,
    );
  }
  if (text === null) {
    return { value: null, write: io.save };
  }
  try {
    return { value: parse(text), write: io.save };
  } catch (error) {
    return await setAside(
      io,
      names,
      `${names.file} did not parse: ${errorMessage(error)}`,
    );
  }
}
