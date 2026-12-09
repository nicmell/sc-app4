import assert from "node:assert/strict";
import { test } from "node:test";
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

test("an address without a port, or a port that is not a port, is an error", () => {
  assert.throws(
    () => resolveSettings({ sclang: "nowhere" }),
    /sclang must be "host:port"/,
  );
  assert.throws(
    () => resolveSettings({ wsPort: 0 }),
    /wsPort must be a port number/,
  );
  assert.throws(
    () => resolveSettings({ wsPort: "57131" as unknown as number }),
    /wsPort must be a port number/,
  );
});

test("an address has a host and a port, and anything else is an error", () => {
  assert.deepEqual(parseAddress("127.0.0.1:57130"), {
    host: "127.0.0.1",
    port: 57130,
  });
  assert.throws(
    () => parseAddress("127.0.0.1"),
    /sclang must be "host:port", not "127\.0\.0\.1"/,
  );
  assert.throws(
    () => parseAddress("127.0.0.1:70000"),
    /sclang must be "host:port"/,
  );
  assert.throws(
    () => parseAddress(57120 as unknown as string),
    /sclang must be "host:port", not 57120/,
  );
});
