import assert from "node:assert/strict";

import { test } from "@rstest/core";

import {
  DEFAULT_SETTINGS,
  parseAddress,
  resolveSettings,
} from "../../src/bridge/settings.ts";

test("missing settings take their defaults", () => {
  assert.deepEqual(resolveSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(resolveSettings({ wsPort: 4000 }), {
    sclang: DEFAULT_SETTINGS.sclang,
    wsPort: 4000,
  });
});

test("a wsPort of 0 is an error", () => {
  assert.throws(() => resolveSettings({ wsPort: 0 }));
});

test("an address has a host and a port, and anything else is an error", () => {
  assert.deepEqual(parseAddress("127.0.0.1:57130"), {
    host: "127.0.0.1",
    port: 57130,
  });
  assert.throws(() => parseAddress("127.0.0.1"));
  assert.throws(() => parseAddress("127.0.0.1:70000"));
  assert.throws(() => parseAddress(57120));
});
