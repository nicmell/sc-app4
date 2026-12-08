// The scopes of the RPC with the real sclang and scsynth: scope, unscope and their pages.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import type { ScopePage } from "../../src/protocol.ts";
import { freeUdpPort, Session, sleep } from "./harness.ts";

type Page = ScopePage & { at: number };

async function waitFor<T>(read: () => Promise<T | undefined> | T | undefined, timeout: number, what: string): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`${what} within ${timeout} ms`);
    await sleep(20);
  }
}

function running(port: number): boolean {
  try {
    execFileSync("pgrep", ["-f", `scsynth -u ${port} `]);
    return true;
  } catch {
    return false;
  }
}

/** Makes the default server of the session on a free UDP port, without inputs, so that macOS asks for no microphone. */
async function makeServer(b: Session): Promise<number> {
  const port = await freeUdpPort();
  await b.eval(
    `Server.default = Server(\\scopeTest, NetAddr("127.0.0.1", ${port})); s = Server.default;` +
      ` s.options.numInputBusChannels = 0; nil`,
  );
  return port;
}

/** Boots the default server of the session. Disposing the result quits it, and kills it if it still runs after 5 s. */
async function boot(b: Session, made?: number): Promise<AsyncDisposable> {
  const port = made ?? (await makeServer(b));
  await b.eval("s.waitForBoot { ~booted = true }; nil");
  await waitFor(async () => ((await b.eval("~booted == true")).value === true ? true : undefined), 30_000, "no boot");
  return {
    async [Symbol.asyncDispose]() {
      await b.eval("s.quit; nil").catch(() => {});
      await waitFor(() => (running(port) ? undefined : true), 5000, "scsynth still runs").catch(() => {
        execFileSync("pkill", ["-f", `scsynth -u ${port} `]);
      });
    },
  };
}

/** The pages of the scopes of the session, from now on. */
function pagesOf(b: Session): Page[] {
  const pages: Page[] = [];
  b.client.on("scope", (page) => pages.push({ ...page, at: Date.now() }));
  return pages;
}

/** The first page after the first `from` pages that passes `check`. */
function nextPage(pages: Page[], from: number, check: (page: Page) => boolean = () => true, timeout = 5000): Promise<Page> {
  return waitFor(() => pages.slice(from).find(check), timeout, "no such page");
}

/** The samples of `channel` in `page`. */
function channel(page: ScopePage, index: number): number[] {
  return Array.from({ length: page.frames }, (_, frame) => page.data[frame * page.numChannels + index]);
}

/** Plays `code`, a function of a SynthDef, on the bus `~name`, and waits until its synth runs. */
async function play(b: Session, name: string, channels: number, code: string) {
  await b.eval(
    `fork { ~${name} = Bus.audio(s, ${channels}); SynthDef(\\${name}, ${code}).add; s.sync;` +
      ` ~${name}Synth = Synth(\\${name}, [out: ~${name}.index]) }; nil`,
  );
  await waitFor(async () => ((await b.eval(`~${name}Synth.notNil`)).value === true ? true : undefined), 5000, `no synth ${name}`);
  return (await b.eval(`~${name}.index`)).value as number;
}

test("scope answers the defaults of Server:scope, and keeps its settings inside the specs of the window", async () => {
  await using b = await Session.start("scope_answers_the_defaults_of_server_scope");
  await b.eval("s.options.numOutputBusChannels = 3; nil");
  const audioBusses = (await b.eval("s.options.numAudioBusChannels")).value;
  const controlBusses = (await b.eval("s.options.numControlBusChannels")).value;

  const first = await b.ok("scope");
  assert.deepEqual(first, { scope: first.scope, numChannels: 3, index: 0, bufsize: 4096, cycle: 1024, rate: "audio" });
  const other = await b.ok("scope", { index: 4 });
  assert.deepEqual([other.numChannels, other.index], [2, 4]);
  assert.notEqual(other.scope, first.scope);

  const wide = await b.ok("scope", { index: 100_000, numChannels: 500, zoom: 0.1, rate: "control" });
  assert.deepEqual([wide.numChannels, wide.index, wide.cycle, wide.rate], [128, controlBusses, 4096, "control"]);
  const narrow = await b.ok("scope", { scope: wide.scope, rate: "audio", zoom: 100, bufsize: 100 });
  assert.deepEqual(narrow, { scope: wide.scope, numChannels: 128, index: audioBusses, bufsize: 128, cycle: 64, rate: "audio" });

  assert.equal((await b.err("scope", { scope: "99" })).code, -32002);
  assert.equal((await b.err("scope", { rate: "fast" }, "invalid")).code, -32602);
  assert.deepEqual(await b.ok("unscope", { scope: first.scope }), { removed: true });
  assert.deepEqual(await b.ok("unscope", { scope: first.scope }), { removed: false });
});

test("scope refuses a remote server, as Stethoscope does", async () => {
  await using b = await Session.start("scope_refuses_a_remote_server");
  await b.eval(`Server.default = Server(\\remote, NetAddr("192.0.2.1", 57110)); nil`);
  const error = await b.err("scope");
  assert.equal(error.code, -32000);
  assert.ok(error.message.includes("Can not scope on remote server."), error.message);
  assert.deepEqual(error.data, { class: "Error" });
});

test("a page holds cycle consecutive samples of each channel, interleaved", async () => {
  await using b = await Session.start("scope_pages_hold_consecutive_samples");
  await using _server = await boot(b);
  const pages = pagesOf(b);
  const index = await play(b, "ramp", 2, "{ |out| var r = Phasor.ar(0, 1, 0, 2 ** 24); Out.ar(out, [r, r.neg]) }");
  const info = await b.ok("scope", { index, numChannels: 2 });
  assert.deepEqual(info, { scope: info.scope, numChannels: 2, index, bufsize: 4096, cycle: 1024, rate: "audio" });
  await nextPage(pages, 2);
  for (const page of pages.slice(0, 3)) {
    assert.deepEqual([page.scope, page.numChannels, page.frames, page.data.length], [info.scope, 2, 1024, 2048]);
    const left = channel(page, 0);
    const right = channel(page, 1);
    assert.deepEqual(new Set(left.slice(1).map((value, frame) => value - left[frame])), new Set([1]), `page ${page.page}`);
    assert.deepEqual(right, left.map((value) => -value));
  }
  assert.ok(pages[1].page > pages[0].page);
});

test("scope with an id changes the bus, the channels and the cycle of the next pages", async () => {
  await using b = await Session.start("scope_with_an_id_changes_the_next_pages");
  await using _server = await boot(b);
  const pages = pagesOf(b);
  const quarter = await play(b, "quarter", 1, "{ |out| Out.ar(out, K2A.ar(0.25)) }");
  const pair = await play(b, "pair", 2, "{ |out| Out.ar(out, K2A.ar([-0.5, 0.75])) }");
  const { scope } = await b.ok("scope", { index: quarter, numChannels: 1 });
  const first = await nextPage(pages, 0);
  assert.deepEqual([first.numChannels, first.frames, new Set(first.data)], [1, 1024, new Set([0.25])]);

  await b.ok("scope", { scope, index: pair, numChannels: 2 });
  const moved = await nextPage(pages, pages.length, (page) => page.numChannels === 2);
  assert.deepEqual([new Set(channel(moved, 0)), new Set(channel(moved, 1))], [new Set([-0.5]), new Set([0.75])]);

  assert.equal((await b.ok("scope", { scope, zoom: 4 })).cycle, 256);
  const zoomed = await nextPage(pages, pages.length, (page) => page.frames === 256);
  assert.equal(zoomed.data.length, 512);
});

test("unscope stops the pages, and hello stops every scope", async () => {
  await using b = await Session.start("unscope_and_hello_stop_the_pages");
  await using _server = await boot(b);
  const pages = pagesOf(b);
  const { scope } = await b.ok("scope");
  await nextPage(pages, 0);
  assert.deepEqual(await b.ok("unscope", { scope }), { removed: true });
  await sleep(300);
  let seen = pages.length;
  await sleep(500);
  assert.equal(pages.length, seen, "a page after unscope");

  await b.ok("scope");
  await nextPage(pages, seen);
  await b.ok("hello");
  await sleep(300);
  seen = pages.length;
  await sleep(500);
  assert.equal(pages.length, seen, "a page after hello");
});

test("after Cmd+. the pages go on, through ServerTree", async () => {
  await using b = await Session.start("scope_pages_go_on_after_cmd_period");
  await using _server = await boot(b);
  const pages = pagesOf(b);
  await b.ok("scope");
  await nextPage(pages, 0);
  await b.eval("thisProcess.stop; nil");
  const stopped = Date.now();
  await nextPage(pages, 0, (page) => page.at > stopped + 200);
});

test("a scope made before the boot sends its pages after it", async () => {
  await using b = await Session.start("scope_made_before_the_boot");
  const port = await makeServer(b);
  const pages = pagesOf(b);
  await b.ok("scope");
  await sleep(300);
  assert.equal(pages.length, 0);
  await using _server = await boot(b, port);
  await nextPage(pages, 0, () => true, 10_000);
});

test("a scope sends at most one page every 50 ms, as a ScopeView refreshes", async () => {
  await using b = await Session.start("scope_sends_at_most_one_page_every_50_ms");
  await using _server = await boot(b);
  const pages = pagesOf(b);
  await b.ok("scope", { zoom: 16 });
  const first = await nextPage(pages, 0);
  await sleep(1000);
  const inOneSecond = pages.filter((page) => page.at > first.at && page.at <= first.at + 1000).length;
  assert.ok(inOneSecond >= 1 && inOneSecond <= 21, `${inOneSecond} pages in 1 s`);
});

test("rate control scopes a control bus", async () => {
  await using b = await Session.start("scope_rate_control_scopes_a_control_bus");
  await using _server = await boot(b);
  const pages = pagesOf(b);
  await b.eval("~level = Bus.control(s, 1).set(0.75); nil");
  const index = (await b.eval("~level.index")).value as number;
  await b.ok("scope", { index, numChannels: 1, rate: "control" });
  const page = await nextPage(pages, 0, (candidate) => candidate.data[0] !== 0);
  assert.deepEqual(new Set(page.data), new Set([0.75]));
});
