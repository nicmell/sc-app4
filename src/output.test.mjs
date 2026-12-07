import assert from "node:assert/strict";
import { test } from "node:test";
import { appendStdio, onOutput } from "./output.ts";

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 50));

test("the chunks of one frame make one change, and a seq already shown shows no more", async () => {
  const changes = [];
  const remove = onOutput((text) => changes.push(text));
  changes.length = 0;
  appendStdio({ ring: 1, seq: 0, text: "compiling\n" });
  appendStdio({ ring: 1, seq: 1, text: "welcome\n" });
  assert.deepEqual(changes, []);
  await nextFrame();
  assert.deepEqual(changes, ["compiling\nwelcome\n"]);
  // A new WebSocket brings the ring of the bridge again, then a new chunk.
  appendStdio({ ring: 1, seq: 0, text: "compiling\n" });
  appendStdio({ ring: 1, seq: 1, text: "welcome\n" });
  appendStdio({ ring: 1, seq: 2, text: "-> 3\n" });
  await nextFrame();
  assert.deepEqual(changes, ["compiling\nwelcome\n", "compiling\nwelcome\n-> 3\n"]);
  remove();
});

test("the ring of a new bridge shows from its first seq, once", async () => {
  const changes = [];
  const remove = onOutput((text) => changes.push(text));
  changes.length = 0;
  appendStdio({ ring: 2, seq: 0, text: "sclang started, pid 7\n" });
  await nextFrame();
  appendStdio({ ring: 2, seq: 0, text: "sclang started, pid 7\n" });
  await nextFrame();
  assert.equal(changes.length, 1);
  assert.ok(changes[0].endsWith("-> 3\nsclang started, pid 7\n"), changes[0]);
  remove();
});
