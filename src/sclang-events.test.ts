import assert from "node:assert/strict";
import { test } from "node:test";

import { loaderText, outputEvents } from "./sclang-events.ts";

import type { SclangEvent } from "./sclang-events.ts";

/** The text that `events` give, and the exit codes. */
function play(events: SclangEvent[]): {
  text: string;
  exits: (number | null)[];
} {
  let text = "";
  const exits: (number | null)[] = [];
  const handle = outputEvents(
    (more) => {
      text += more;
    },
    (code) => exits.push(code),
  );
  for (const event of events) {
    handle(event);
  }
  return { text, exits };
}

test("a UTF-8 character split across two chunks comes out once, and the other stream keeps its own decoder", () => {
  // "é" is 0xC3 0xA9 in UTF-8.
  const { text } = play([
    { event: "output", stream: "stdout", bytes: [0x61, 0xc3] },
    { event: "output", stream: "stderr", bytes: [0x62, 0x0a] },
    { event: "output", stream: "stdout", bytes: [0xa9, 0x0a] },
  ]);
  assert.equal(text, "ab\né\n");
});

test("the exit writes its line after what the decoders still held, and reaches onExit", () => {
  assert.deepEqual(
    play([
      { event: "output", stream: "stdout", bytes: [0x61] },
      { event: "exit", code: 1 },
    ]),
    {
      text: "asclang exited with code 1\n",
      exits: [1],
    },
  );
  assert.deepEqual(play([{ event: "exit", code: null }]), {
    text: "sclang exited after a signal\n",
    exits: [null],
  });
});

test("the loader shows the start, its failure and an exit, and nothing outside Tauri", () => {
  assert.equal(loaderText({ state: "outside" }), undefined);
  assert.equal(loaderText({ state: "starting" }), "Starting sclang…");
  assert.equal(loaderText({ state: "running" }), "Starting sclang…");
  assert.equal(
    loaderText({ state: "failed", message: "UDP port 57120 is busy" }),
    "Cannot start sclang: UDP port 57120 is busy",
  );
  assert.equal(
    loaderText({ state: "exited", code: 1 }),
    "sclang exited with code 1",
  );
});
