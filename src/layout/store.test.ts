import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { parseLayout } from "./model.ts";
import { createSaver, openStore } from "./store.ts";

/** Resolves once the promises that wait now have run, and the timers of 0 ms too. */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

test("a save that waits takes the latest text, after the save in flight", async () => {
  const writes: { text: string; done: () => void }[] = [];
  const saver = createSaver(async (text) => {
    await new Promise<void>((resolve) => {
      writes.push({ text, done: resolve });
    });
  }, 0);
  const texts = () => writes.map(({ text }) => text);
  saver.save("first");
  const first = saver.flush();
  saver.save("second");
  saver.save("third");
  const rest = saver.flush();
  await settle();
  assert.deepEqual(texts(), ["first"]);
  writes[0]?.done();
  await settle();
  assert.deepEqual(texts(), ["first", "third"]);
  writes[1]?.done();
  await Promise.all([first, rest]);
  assert.deepEqual(texts(), ["first", "third"]);
});

/** A load or a set aside that fails, after the promises that wait now. */
async function fail(): Promise<never> {
  await settle();
  throw new Error("permission denied");
}

/** Records each text of a save in `saves`. */
function recordTo(saves: string[]): (text: string) => Promise<void> {
  return async (text) => {
    await settle();
    saves.push(text);
  };
}

test("a layout that does not parse is set aside before the default layout loads", async () => {
  const events: string[] = [];
  const stored = await openStore(
    "layout",
    {
      load: async () => await Promise.resolve('{ "version": 1, "content": ['),
      setAside: async () => {
        await settle();
        events.push("set aside");
      },
      save: recordTo([]),
    },
    parseLayout,
  );
  events.push("default layout");
  assert.deepEqual(events, ["set aside", "default layout"]);
  assert.equal(stored.value, null);
  assert.notEqual(stored.error, undefined);
});

test("a file that cannot be read is set aside before the default loads", async () => {
  const events: string[] = [];
  const stored = await openStore(
    "layout",
    {
      load: fail,
      setAside: async () => {
        await settle();
        events.push("set aside");
      },
      save: recordTo([]),
    },
    parseLayout,
  );
  events.push("default layout");
  assert.deepEqual(events, ["set aside", "default layout"]);
  assert.equal(stored.value, null);
  assert.notEqual(stored.error, undefined);
});

test("a file that can be neither read nor set aside is not saved", async () => {
  const saves: string[] = [];
  const stored = await openStore(
    "snippet",
    { load: fail, setAside: fail, save: recordTo(saves) },
    (text) => text,
  );
  await stored.write?.("the text of the user is gone");
  assert.deepEqual(saves, []);
  assert.notEqual(stored.error, undefined);
});
