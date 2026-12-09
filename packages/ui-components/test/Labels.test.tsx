import assert from "node:assert/strict";

import { afterEach, test } from "@rstest/core";
import { cleanup, render, screen } from "@testing-library/react";

import { Fader, Knob, RockerSwitch } from "../src/index.ts";

afterEach(() => {
  cleanup();
});

test("Knob, Fader and RockerSwitch take their accessible name from their label", () => {
  render(
    <>
      <Knob label="Pan" min={-1} max={1} defaultValue={0} />
      <Fader label="Freq" min={0} max={1} defaultValue={0.5} />
      <RockerSwitch label="Gate" defaultChecked />
    </>,
  );
  for (const [role, name] of [
    ["slider", "Pan"],
    ["slider", "Freq"],
    ["switch", "Gate"],
  ] as const) {
    assert.equal(screen.getAllByRole(role, { name }).length, 1, name);
  }
});
