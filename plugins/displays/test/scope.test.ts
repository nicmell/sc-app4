// The sclang code of displays with the real sclang and scsynth: displays.scope, displays.unscope and the pages of the
// scopes.
import assert from "node:assert/strict";

import { test } from "@rstest/core";
import { RpcError } from "sclang-rpc";

import { ScopePages, scopeInfo } from "../src/scope-api.ts";

import { Sclang, sleep, waitFor } from "./harness.ts";

import type { ScopeInfo, ScopePage } from "../src/scope-api.ts";

type Page = ScopePage & { at: number };

/** The pages of the scopes of `sclang`, from now on. */
function pagesOf(sclang: Sclang): Page[] {
  const pages: Page[] = [];
  const joiner = new ScopePages((page) =>
    pages.push({ ...page, at: Date.now() }),
  );
  sclang.client.onOsc("/displays/scope", (args) => {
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
  sclang: Sclang,
  params: Record<string, string | number> = {},
): Promise<ScopeInfo> {
  const answer = await sclang.client.call("displays.scope", params);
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
  sclang: Sclang,
  name: string,
  channels: number,
  code: string,
): Promise<number> {
  await sclang.eval(
    `fork { ~${name} = Bus.audio(s, ${channels}); SynthDef(\\${name}, ${code}).add; s.sync;` +
      ` ~${name}Synth = Synth(\\${name}, [out: ~${name}.index]) }; nil`,
  );
  await waitFor(
    async () =>
      (await sclang.value(`~${name}Synth.notNil`)) === true ? true : undefined,
    5000,
    `no synth ${name}`,
  );
  return await sclang.evalNumber(`~${name}.index`);
}

test("displays.scope answers the defaults of Server:scope, and keeps its settings inside the specs of the window", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  await sclang.eval("s.options.numOutputBusChannels = 3; nil");
  const audioBusses = await sclang.evalNumber("s.options.numAudioBusChannels");
  const controlBusses = await sclang.evalNumber(
    "s.options.numControlBusChannels",
  );

  const first = await scope(sclang);
  assert.deepEqual(first, {
    scope: first.scope,
    numChannels: 3,
    index: 0,
    bufsize: 4096,
    cycle: 1024,
    rate: "audio",
  });
  const other = await scope(sclang, { index: 4 });
  assert.deepEqual([other.numChannels, other.index], [2, 4]);
  assert.notEqual(other.scope, first.scope);

  const wide = await scope(sclang, {
    index: 100_000,
    numChannels: 500,
    zoom: 0.1,
    rate: "control",
  });
  assert.deepEqual(
    [wide.numChannels, wide.index, wide.cycle, wide.rate],
    [128, controlBusses, 4096, "control"],
  );
  const narrow = await scope(sclang, {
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

  const unknownScope = await failure(scope(sclang, { scope: "99" }));
  assert.equal(unknownScope.code, -32002);
  const badRate = await failure(scope(sclang, { rate: "fast" }));
  assert.equal(badRate.code, -32602);
  assert.deepEqual(
    await sclang.client.call("displays.unscope", { scope: first.scope }),
    { removed: true },
  );
  assert.deepEqual(
    await sclang.client.call("displays.unscope", { scope: first.scope }),
    { removed: false },
  );
});

test("a page holds cycle consecutive samples of each channel, interleaved", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  const index = await play(
    sclang,
    "ramp",
    2,
    "{ |out| var r = Phasor.ar(0, 1, 0, 2 ** 24); Out.ar(out, [r, r.neg]) }",
  );
  const info = await scope(sclang, { index, numChannels: 2 });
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

test("displays.scope with an id changes the bus, the channels and the cycle of the next pages", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  const quarter = await play(
    sclang,
    "quarter",
    1,
    "{ |out| Out.ar(out, K2A.ar(0.25)) }",
  );
  const pair = await play(
    sclang,
    "pair",
    2,
    "{ |out| Out.ar(out, K2A.ar([-0.5, 0.75])) }",
  );
  const { scope: id } = await scope(sclang, {
    index: quarter,
    numChannels: 1,
  });
  const first = await nextPage(pages, 0);
  assert.deepEqual(
    [first.numChannels, first.frames, new Set(first.data)],
    [1, 1024, new Set([0.25])],
  );

  await scope(sclang, { scope: id, index: pair, numChannels: 2 });
  const moved = await nextPage(
    pages,
    pages.length,
    (page) => page.numChannels === 2,
  );
  assert.deepEqual(
    [new Set(channel(moved, 0)), new Set(channel(moved, 1))],
    [new Set([-0.5]), new Set([0.75])],
  );

  const zoomedInfo = await scope(sclang, { scope: id, zoom: 4 });
  assert.equal(zoomedInfo.cycle, 256);
  const zoomed = await nextPage(
    pages,
    pages.length,
    (page) => page.frames === 256,
  );
  assert.equal(zoomed.data.length, 512);
});

test("displays.unscope stops the pages", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  const { scope: id } = await scope(sclang);
  await nextPage(pages, 0);
  assert.deepEqual(
    await sclang.client.call("displays.unscope", { scope: id }),
    { removed: true },
  );
  await sleep(300);
  const seen = pages.length;
  await sleep(500);
  assert.equal(pages.length, seen, "a page after unscope");
});

test("after Cmd+. the pages go on, through ServerTree", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  await scope(sclang);
  await nextPage(pages, 0);
  await sclang.eval("thisProcess.stop; nil");
  const stopped = Date.now();
  await nextPage(pages, 0, (page) => page.at > stopped + 200);
});

test("a scope made before the boot sends its pages after it", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  await sclang.eval("s.quit; nil");
  await waitFor(
    async () =>
      (await sclang.value("s.serverRunning")) === false ? true : undefined,
    10_000,
    "the server still runs",
  );
  await scope(sclang);
  await sclang.eval("s.boot; nil");
  await nextPage(pages, 0, () => true, 20_000);
});

test("a scope sends at most one page every 50 ms, as a ScopeView refreshes", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  await scope(sclang, { zoom: 16 });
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
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  const info = await scope(sclang, {
    numChannels: 1,
    bufsize: 96_000,
    zoom: 0.01,
  });
  assert.equal(info.cycle, 96_000);
  const page = await nextPage(pages, 0, () => true, 10_000);
  assert.deepEqual([page.frames, page.data.length], [96_000, 96_000]);
});

test("new scopes take no new SynthDef on scsynth, which holds a limited number of them", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  const openAndClose = async () => {
    const { scope: id } = await scope(sclang);
    await nextPage(pages, pages.length, (page) => page.scope === id);
    await sclang.client.call("displays.unscope", { scope: id });
  };
  // s.numSynthDefs comes from the /status replies, which sclang asks for every 0.7 s.
  const synthDefs = async () => {
    await sleep(1500);
    return await sclang.evalNumber("s.numSynthDefs");
  };
  await openAndClose();
  const before = await synthDefs();
  for (let round = 0; round < 10; round++) {
    await openAndClose();
  }
  assert.equal(await synthDefs(), before);
});

test("rate control scopes a control bus", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const pages = pagesOf(sclang);
  await sclang.eval("~level = Bus.control(s, 1).set(0.75); nil");
  const index = await sclang.evalNumber("~level.index");
  await scope(sclang, { index, numChannels: 1, rate: "control" });
  const page = await nextPage(pages, 0, (candidate) => candidate.data[0] !== 0);
  assert.deepEqual(new Set(page.data), new Set([0.75]));
});

test("the test server boots with no inputs and no outputs, whatever the options of s ask for", async () => {
  await using sclang = await Sclang.start();
  // What a startup.scd that sets the busses of s does.
  await sclang.eval(
    "s.options.numInputBusChannels = 2; s.options.numOutputBusChannels = 2; nil",
  );
  await sclang.booted();
  const command = sclang.scsynthCommand() ?? "no scsynth";
  assert.ok(command.includes(" -i 0 ") && command.includes(" -o 0 "), command);
});
