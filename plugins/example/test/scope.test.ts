// The sclang code of the example with the real sclang and scsynth: its synth, example.scope, example.unscope and the
// pages of the scopes.
import assert from "node:assert/strict";

import { test } from "@rstest/core";
import { RpcError } from "sclang-rpc";

import { ScopePages, scopeInfo } from "../src/scope-api.ts";

import { Example, sleep, waitFor } from "./harness.ts";

import type { ScopeInfo, ScopePage } from "../src/scope-api.ts";

type Page = ScopePage & { at: number };

/** The pages of the scopes of `example`, from now on. */
function pagesOf(example: Example): Page[] {
  const pages: Page[] = [];
  const joiner = new ScopePages((page) =>
    pages.push({ ...page, at: Date.now() }),
  );
  example.client.onOsc("/example/scope", (args) => {
    joiner.push(args);
  });
  return pages;
}

/** The first page after the first `from` pages that passes `check`. */
async function nextPage(
  pages: Page[],
  from: number,
  check: (page: Page) => boolean = () => true,
  timeout = 5000,
): Promise<Page> {
  return await waitFor(
    () => pages.slice(from).find((page) => check(page)),
    timeout,
    "no such page",
  );
}

/** The samples of channel `index` in `page`. */
function channel(page: ScopePage, index: number): number[] {
  return Array.from(
    { length: page.frames },
    (_, frame) => page.data[frame * page.numChannels + index] ?? NaN,
  );
}

async function scope(
  example: Example,
  params: Record<string, string | number> = {},
): Promise<ScopeInfo> {
  const answer = await example.client.call("example.scope", params);
  const info = scopeInfo(answer);
  if (!info) {
    throw new Error(`not a scope: ${JSON.stringify(answer)}`);
  }
  return info;
}

async function failure(call: Promise<unknown>): Promise<RpcError> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RpcError) {
      return error;
    }
    throw error;
  }
  throw new Error("the call should fail");
}

/** Plays `code`, the function of a SynthDef with the argument out, on the new bus ~name, and waits for its synth. */
async function play(
  example: Example,
  name: string,
  channels: number,
  code: string,
): Promise<number> {
  await example.eval(
    `fork { ~${name} = Bus.audio(s, ${channels}); SynthDef(\\${name}, ${code}).add; s.sync;` +
      ` ~${name}Synth = Synth(\\${name}, [out: ~${name}.index]) }; nil`,
  );
  await waitFor(
    async () =>
      (await example.value(`~${name}Synth.notNil`)) === true ? true : undefined,
    5000,
    `no synth ${name}`,
  );
  return await example.evalNumber(`~${name}.index`);
}

/** How many times channel `index` of `page` changes its sign. */
function crossings(page: ScopePage, index = 0): number {
  const samples = channel(page, index);
  return samples
    .slice(1)
    .filter(
      (value, frame) => Math.sign(value) !== Math.sign(samples[frame] ?? value),
    ).length;
}

test("at its start, sclang boots the server and plays the sine of the example, whose frequency follows ~freq", async () => {
  await using example = await Example.start();
  await example.booted();
  assert.equal(await example.value("~freq.rate == \\control"), true);
  const pages = pagesOf(example);
  const { scope: id } = await scope(example, { index: 0, numChannels: 1 });
  const at440 = crossings(
    await nextPage(pages, 0, (page) => page.scope === id),
  );
  await example.eval("~freq.set(220); nil");
  const changed = Date.now();
  const at220 = crossings(
    await nextPage(
      pages,
      0,
      (page) => page.scope === id && page.at > changed + 200,
    ),
  );
  assert.ok(
    at440 > 0 && at440 / at220 > 1.5 && at440 / at220 < 2.5,
    `${at440} sign changes at 440 Hz, ${at220} at 220 Hz`,
  );
});

/** The largest absolute sample of channel `index` in `page`. */
function peak(page: ScopePage, index = 0): number {
  return Math.max(...channel(page, index).map((value) => Math.abs(value)));
}

/** The first page of the scope `id` that comes 200 ms after now: the bus that `code` set has settled. */
async function pageAfter(
  example: Example,
  pages: Page[],
  id: string,
  code: string,
): Promise<Page> {
  await example.eval(code);
  const changed = Date.now();
  return await nextPage(
    pages,
    0,
    (page) => page.scope === id && page.at > changed + 200,
  );
}

test("~gate at 0 silences the sine of the example, and at 1 it plays again", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  const { scope: id } = await scope(example, { index: 0, numChannels: 1 });
  const closed = peak(await pageAfter(example, pages, id, "~gate.set(0); nil"));
  const open = peak(await pageAfter(example, pages, id, "~gate.set(1); nil"));
  assert.ok(
    closed < 1e-4 && open > 0.05,
    `peak ${closed} with the gate at 0, ${open} at 1`,
  );
});

test("~pan at -1 leaves the right channel of the sine silent", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  const { scope: id } = await scope(example, { index: 0, numChannels: 2 });
  const page = await pageAfter(example, pages, id, "~pan.set(-1); nil");
  assert.ok(
    peak(page, 0) > 0.05 && peak(page, 1) < 1e-4,
    `peak ${peak(page, 0)} on the left, ${peak(page, 1)} on the right`,
  );
});

test("example.scope answers the defaults of Server:scope, and keeps its settings inside the specs of the window", async () => {
  await using example = await Example.start();
  await example.booted();
  await example.eval("s.options.numOutputBusChannels = 3; nil");
  const audioBusses = await example.evalNumber("s.options.numAudioBusChannels");
  const controlBusses = await example.evalNumber(
    "s.options.numControlBusChannels",
  );

  const first = await scope(example);
  assert.deepEqual(first, {
    scope: first.scope,
    numChannels: 3,
    index: 0,
    bufsize: 4096,
    cycle: 1024,
    rate: "audio",
  });
  const other = await scope(example, { index: 4 });
  assert.deepEqual([other.numChannels, other.index], [2, 4]);
  assert.notEqual(other.scope, first.scope);

  const wide = await scope(example, {
    index: 100_000,
    numChannels: 500,
    zoom: 0.1,
    rate: "control",
  });
  assert.deepEqual(
    [wide.numChannels, wide.index, wide.cycle, wide.rate],
    [128, controlBusses, 4096, "control"],
  );
  const narrow = await scope(example, {
    scope: wide.scope,
    rate: "audio",
    zoom: 100,
    bufsize: 100,
  });
  assert.deepEqual(narrow, {
    scope: wide.scope,
    numChannels: 128,
    index: audioBusses,
    bufsize: 128,
    cycle: 64,
    rate: "audio",
  });

  const unknownScope = await failure(scope(example, { scope: "99" }));
  assert.equal(unknownScope.code, -32002);
  const badRate = await failure(scope(example, { rate: "fast" }));
  assert.equal(badRate.code, -32602);
  assert.deepEqual(
    await example.client.call("example.unscope", { scope: first.scope }),
    { removed: true },
  );
  assert.deepEqual(
    await example.client.call("example.unscope", { scope: first.scope }),
    { removed: false },
  );
});

test("a page holds cycle consecutive samples of each channel, interleaved", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  const index = await play(
    example,
    "ramp",
    2,
    "{ |out| var r = Phasor.ar(0, 1, 0, 2 ** 24); Out.ar(out, [r, r.neg]) }",
  );
  const info = await scope(example, { index, numChannels: 2 });
  await nextPage(pages, 2);
  for (const page of pages.slice(0, 3)) {
    assert.deepEqual(
      [page.scope, page.numChannels, page.frames, page.data.length],
      [info.scope, 2, 1024, 2048],
    );
    const left = channel(page, 0);
    const right = channel(page, 1);
    assert.deepEqual(
      new Set(
        left.slice(1).map((value, frame) => value - (left[frame] ?? NaN)),
      ),
      new Set([1]),
      `page ${page.page}`,
    );
    assert.deepEqual(
      right,
      left.map((value) => -value),
    );
  }
  const [first, second] = pages;
  assert.ok(first && second && second.page > first.page);
});

test("example.scope with an id changes the bus, the channels and the cycle of the next pages", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  const quarter = await play(
    example,
    "quarter",
    1,
    "{ |out| Out.ar(out, K2A.ar(0.25)) }",
  );
  const pair = await play(
    example,
    "pair",
    2,
    "{ |out| Out.ar(out, K2A.ar([-0.5, 0.75])) }",
  );
  const { scope: id } = await scope(example, {
    index: quarter,
    numChannels: 1,
  });
  const first = await nextPage(pages, 0);
  assert.deepEqual(
    [first.numChannels, first.frames, new Set(first.data)],
    [1, 1024, new Set([0.25])],
  );

  await scope(example, { scope: id, index: pair, numChannels: 2 });
  const moved = await nextPage(
    pages,
    pages.length,
    (page) => page.numChannels === 2,
  );
  assert.deepEqual(
    [new Set(channel(moved, 0)), new Set(channel(moved, 1))],
    [new Set([-0.5]), new Set([0.75])],
  );

  const zoomedInfo = await scope(example, { scope: id, zoom: 4 });
  assert.equal(zoomedInfo.cycle, 256);
  const zoomed = await nextPage(
    pages,
    pages.length,
    (page) => page.frames === 256,
  );
  assert.equal(zoomed.data.length, 512);
});

test("example.unscope stops the pages", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  const { scope: id } = await scope(example);
  await nextPage(pages, 0);
  assert.deepEqual(
    await example.client.call("example.unscope", { scope: id }),
    { removed: true },
  );
  await sleep(300);
  const seen = pages.length;
  await sleep(500);
  assert.equal(pages.length, seen, "a page after unscope");
});

test("after Cmd+. the pages go on, through ServerTree", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  await scope(example);
  await nextPage(pages, 0);
  await example.eval("thisProcess.stop; nil");
  const stopped = Date.now();
  await nextPage(pages, 0, (page) => page.at > stopped + 200);
});

test("a scope made before the boot sends its pages after it", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  await example.eval("s.quit; nil");
  await waitFor(
    async () =>
      (await example.value("s.serverRunning")) === false ? true : undefined,
    10_000,
    "the server still runs",
  );
  await scope(example);
  await example.eval("s.boot; nil");
  await nextPage(pages, 0, () => true, 20_000);
});

test("a scope sends at most one page every 50 ms, as a ScopeView refreshes", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  await scope(example, { zoom: 16 });
  const first = await nextPage(pages, 0);
  await sleep(1000);
  const inOneSecond = pages.filter(
    (page) => page.at > first.at && page.at <= first.at + 1000,
  ).length;
  assert.ok(
    inOneSecond >= 1 && inOneSecond <= 21,
    `${inOneSecond} pages in 1 s`,
  );
});

test("a page longer than 1 s arrives", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  const info = await scope(example, {
    numChannels: 1,
    bufsize: 96_000,
    zoom: 0.01,
  });
  assert.equal(info.cycle, 96_000);
  const page = await nextPage(pages, 0, () => true, 10_000);
  assert.deepEqual([page.frames, page.data.length], [96_000, 96_000]);
});

test("new scopes take no new SynthDef on scsynth, which holds a limited number of them", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  const openAndClose = async () => {
    const { scope: id } = await scope(example);
    await nextPage(pages, pages.length, (page) => page.scope === id);
    await example.client.call("example.unscope", { scope: id });
  };
  // s.numSynthDefs comes from the /status replies, which sclang asks for every 0.7 s.
  const synthDefs = async () => {
    await sleep(1500);
    return await example.evalNumber("s.numSynthDefs");
  };
  await openAndClose();
  const before = await synthDefs();
  for (let round = 0; round < 10; round++) {
    await openAndClose();
  }
  assert.equal(await synthDefs(), before);
});

test("rate control scopes a control bus", async () => {
  await using example = await Example.start();
  await example.booted();
  const pages = pagesOf(example);
  await example.eval("~level = Bus.control(s, 1).set(0.75); nil");
  const index = await example.evalNumber("~level.index");
  await scope(example, { index, numChannels: 1, rate: "control" });
  const page = await nextPage(pages, 0, (candidate) => candidate.data[0] !== 0);
  assert.deepEqual(new Set(page.data), new Set([0.75]));
});
