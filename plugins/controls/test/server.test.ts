// The test server of test/fixtures with the real sclang and scsynth.
import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { Sclang, waitFor } from "./harness.ts";

test("scsynth starts with no inputs and no outputs", async () => {
  await using sclang = await Sclang.start();
  await sclang.booted();
  const first = sclang.scsynthCommand() ?? "no scsynth";
  assert.ok(
    first.includes(" -i 0 ") && first.includes(" -o 0 "),
    `the first boot: ${first}`,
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
