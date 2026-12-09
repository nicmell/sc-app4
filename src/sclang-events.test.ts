import assert from "node:assert/strict";

import { test } from "@rstest/core";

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

test("the exit of sclang, with its code or after a signal, reaches onExit", () => {
  assert.deepEqual(play([{ event: "exit", code: 1 }]).exits, [1]);
  assert.deepEqual(play([{ event: "exit", code: null }]).exits, [null]);
});

test("the loader shows the reason of a failed start, and nothing outside Tauri", () => {
  assert.equal(loaderText({ state: "outside" }), undefined);
  assert.match(
    loaderText({ state: "failed", message: "UDP port 57120 is busy" }) ?? "",
    /UDP port 57120 is busy/u,
  );
});
