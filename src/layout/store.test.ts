import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { createSaver, loadLayout } from "./store.ts";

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

test("a layout that does not parse is set aside before the default layout loads", async () => {
  const events: string[] = [];
  const stored = await loadLayout({
    load: async () => await Promise.resolve('{ "version": 1, "content": ['),
    setAside: async () => {
      await settle();
      events.push("set aside");
    },
  });
  events.push("default layout");
  assert.deepEqual(events, ["set aside", "default layout"]);
  assert.equal(stored.layout, null);
  assert.notEqual(stored.error, undefined);
});
