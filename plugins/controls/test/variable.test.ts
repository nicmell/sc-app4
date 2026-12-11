// The requests of the controls with the real sclang: the functions of src/variable.ts and src/spec-lookup.ts, through
// the client of the harness. sclang is the oracle of the mapping of src/spec.ts.
import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { lookupSpec } from "../src/spec-lookup.ts";
import { map, unmap } from "../src/spec.ts";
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

test("a variable named freq gets 20 to 20000 exp without fields", async () => {
  await using sclang = await Sclang.start();
  assert.deepEqual(await lookupSpec(sclang.client, "freq", 440), {
    spec: { minval: 20, maxval: 20_000, warp: "exp", step: 0 },
    units: "Hz",
  });
});

test("a variable without a spec gets the guess of EnvirGui", async () => {
  await using sclang = await Sclang.start();
  assert.equal(await sclang.value("Spec.specs[\\cutoff].isNil"), true);
  assert.deepEqual(await lookupSpec(sclang.client, "cutoff", 800), {
    spec: { minval: 40, maxval: 16_000, warp: "exp", step: 0 },
    units: "",
  });
});

/** A number that sclang printed with `asStringPrec(17)`, which prints the infinities as `inf` and `-inf`. */
function parsed(text: string): number {
  if (text === "inf") {
    return Infinity;
  }
  if (text === "-inf") {
    return -Infinity;
  }
  return Number(text);
}

/** The numbers of `code`, a collection of numbers in sclang. */
async function numbers(sclang: Sclang, code: string): Promise<number[]> {
  const text = await sclang.value(
    `(${code}).collect(_.asStringPrec(17)).join(",")`,
  );
  assert.equal(typeof text, "string", `${code} gives no text`);
  return String(text)
    .split(",")
    .map((part) => parsed(part));
}

/** Whether `actual` is `expected`, within 1e-9 of its size, or the same infinity. */
function near(actual: number, expected: number): boolean {
  if (!Number.isFinite(expected)) {
    return Object.is(actual, expected);
  }
  return Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));
}

/** The specs of the test by their names: the library gives amp and db, and the test adds the others. */
const WARP_SPECS: Record<string, string | undefined> = {
  controlsTestLin: "ControlSpec(-2, 6, \\lin, 0.5)",
  controlsTestExp: "ControlSpec(0.5, 8000, \\exp)",
  amp: undefined,
  controlsTestAmpDown: "ControlSpec(1, 0, \\amp)",
  db: undefined,
  controlsTestSin: "ControlSpec(1, 5, \\sin)",
  controlsTestCos: "ControlSpec(1, 5, \\cos)",
  controlsTestCurve: "ControlSpec(0, 10, 4)",
};

const POSITIONS = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];

test("each warp maps like its ControlSpec", async () => {
  await using sclang = await Sclang.start();
  const misses: string[] = [];
  for (const [name, code] of Object.entries(WARP_SPECS)) {
    if (code !== undefined) {
      await sclang.eval(`Spec.add(\\${name}, ${code}); nil`);
    }
    const looked = await lookupSpec(sclang.client, name, 1);
    assert.ok("spec" in looked, `${name}: ${JSON.stringify(looked)}`);
    const spec = `Spec.specs[\\${name}]`;
    const positions = `[${POSITIONS.join(", ")}]`;
    const mapped = await numbers(
      sclang,
      `${positions}.collect { |p| ${spec}.map(p) }`,
    );
    const unmapped = await numbers(
      sclang,
      `${positions}.collect { |p| ${spec}.unmap(${spec}.map(p)) }`,
    );
    for (const [index, position] of POSITIONS.entries()) {
      const value = mapped[index] ?? NaN;
      const ours = map(looked.spec, position);
      if (!near(ours, value)) {
        misses.push(`${name}.map(${position}): ${ours}, sclang ${value}`);
      }
      const back = unmap(looked.spec, value);
      const expected = unmapped[index] ?? NaN;
      if (!near(back, expected)) {
        misses.push(`${name}.unmap(${value}): ${back}, sclang ${expected}`);
      }
    }
  }
  assert.deepEqual(misses, []);
});
