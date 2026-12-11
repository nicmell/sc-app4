// The requests of the controls with the real sclang: the functions of src/variable.ts, through the client of the
// harness.
import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { environmentHandle, writeVariable } from "../src/variable.ts";

import { Sclang } from "./harness.ts";

test("a number variable takes the value through put", async () => {
  await using sclang = await Sclang.start();
  await sclang.eval("~cutoff = 800; nil");
  const environment = await environmentHandle(sclang.client);
  await writeVariable(
    sclang.client,
    { name: "cutoff", kind: "number", environment },
    1200,
  );
  assert.equal(await sclang.value("~cutoff"), 1200);
});
