import assert from "node:assert/strict";
import { test } from "node:test";
import { appendStdio, onOutput } from "./output.ts";

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 50));

test("the notifications stdio of one frame make one change, and a seq already shown shows no more", async () => {
  const changes = [];
  const remove = onOutput((text) => changes.push(text));
  changes.length = 0;
  appendStdio({ seq: 0, text: "compiling\n" });
  appendStdio({ seq: 1, text: "welcome\n" });
  assert.deepEqual(changes, []);
  await nextFrame();
  assert.deepEqual(changes, ["compiling\nwelcome\n"]);
  // A new WebSocket brings the ring of the bridge again, then a new chunk.
  appendStdio({ seq: 0, text: "compiling\n" });
  appendStdio({ seq: 1, text: "welcome\n" });
  appendStdio({ seq: 2, text: "-> 3\n" });
  await nextFrame();
  assert.deepEqual(changes, ["compiling\nwelcome\n", "compiling\nwelcome\n-> 3\n"]);
  remove();
});
