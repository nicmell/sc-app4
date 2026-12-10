// The sclang code of controls with the real sclang and scsynth: the sine of ControlsSine, and its busses ~freq, ~pan
// and ~gate.
import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { Sclang, sleep, waitFor } from "./harness.ts";

/** What the probe reads: the frequency of the left channel, and the peak of each channel since its reset. */
interface Reading {
  freq: number;
  left: number;
  right: number;
}

/**
 * Plays a probe at the tail of the server, after the sine. It reads the busses 0 and 1, where the sine plays, and
 * writes the frequency of the left channel and the peak of each channel to the control bus ~probe. Its t_reset
 * starts new peaks.
 */
async function startProbe(sclang: Sclang): Promise<void> {
  await sclang.eval(
    "fork { ~probe = Bus.control(s, 3);" +
      " SynthDef(\\controlsProbe, { |out, t_reset| var sound = In.ar(0, 2);" +
      " Out.kr(out, A2K.kr([ZeroCrossing.ar(sound[0]), Peak.ar(sound[0], t_reset), Peak.ar(sound[1], t_reset)])) }).add;" +
      " s.sync; ~probeSynth = Synth.tail(RootNode(s), \\controlsProbe, [out: ~probe]) }; nil",
  );
  await waitFor(
    async () =>
      (await sclang.value("~probeSynth.notNil")) === true ? true : undefined,
    5000,
    "no probe",
  );
}

/** What the probe reads after `code`: 200 ms for the busses that `code` set to settle, then 50 ms of new peaks. */
async function readAfter(sclang: Sclang, code: string): Promise<Reading> {
  await sclang.eval(code);
  await sleep(200);
  await sclang.eval("~probeSynth.set(\\t_reset, 1); nil");
  await sleep(50);
  const channel = async (index: number) =>
    await sclang.evalNumber(`~probe.subBus(${index}).getSynchronous`);
  return {
    freq: await channel(0),
    left: await channel(1),
    right: await channel(2),
  };
}

test("at its start, sclang boots the server and plays the sine of ControlsSine, whose frequency follows ~freq", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  assert.equal(await sclang.value("~freq.rate == \\control"), true);
  await startProbe(sclang);
  const before = await readAfter(sclang, "nil");
  const after = await readAfter(sclang, "~freq.set(220); nil");
  assert.ok(
    Math.abs(before.freq / 440 - 1) < 0.05 &&
      Math.abs(after.freq / 220 - 1) < 0.05,
    `${before.freq} Hz at the start, ${after.freq} Hz after ~freq.set(220)`,
  );
});

test("~gate at 0 silences the sine of ControlsSine, and at 1 it plays again", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  await startProbe(sclang);
  const closed = await readAfter(sclang, "~gate.set(0); nil");
  const open = await readAfter(sclang, "~gate.set(1); nil");
  assert.ok(
    closed.left < 1e-4 && open.left > 0.05,
    `level ${closed.left} with the gate at 0, ${open.left} at 1`,
  );
});

test("~pan at -1 leaves the right channel of the sine silent", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  await startProbe(sclang);
  const panned = await readAfter(sclang, "~pan.set(-1); nil");
  assert.ok(
    panned.left > 0.05 && panned.right < 1e-4,
    `level ${panned.left} on the left, ${panned.right} on the right`,
  );
});

test("the test server boots with no inputs and no outputs, whatever the options of s ask for", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const first = sclang.scsynthCommand() ?? "no scsynth";
  assert.ok(
    first.includes(" -i 0 ") && first.includes(" -o 0 "),
    `the boot of ControlsSine: ${first}`,
  );
  await sclang.eval("s.quit; nil");
  await waitFor(
    () => (sclang.scsynthCommand() === undefined ? true : undefined),
    10_000,
    "scsynth still runs",
  );
  // What a startup.scd that sets the busses of s does.
  await sclang.eval(
    "s.options.numInputBusChannels = 2; s.options.numOutputBusChannels = 2; s.boot; nil",
  );
  await waitFor(
    async () =>
      (await sclang.value("s.serverRunning")) === true ? true : undefined,
    30_000,
    "no boot of the server",
  );
  const again = sclang.scsynthCommand() ?? "no scsynth";
  assert.ok(
    again.includes(" -i 0 ") && again.includes(" -o 0 "),
    `the boot after s.quit: ${again}`,
  );
});
