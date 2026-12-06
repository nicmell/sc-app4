import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS, parseAddress, resolveSettings } from "../src/settings.ts";

test("missing settings take their defaults", () => {
  assert.deepEqual(resolveSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(resolveSettings({ rpcPort: 4000 }), { ...DEFAULT_SETTINGS, rpcPort: 4000 });
});

test("the channel of the language server takes its defaults key by key, and refuses what is not valid", () => {
  assert.deepEqual(resolveSettings({ lsp: { enabled: false } }).lsp, { enabled: false, port: 57132 });
  assert.deepEqual(resolveSettings({ lsp: { port: 6000 } }).lsp, { enabled: true, port: 6000 });
  assert.throws(() => resolveSettings({ lsp: 5 as never }), /lsp must be an object with enabled and port, not 5/);
  assert.throws(() => resolveSettings({ lsp: { enabled: "yes" as never } }), /lsp\.enabled must be true or false/);
  assert.throws(() => resolveSettings({ lsp: { port: 0 } }), /lsp\.port must be a port number from 1 to 65535, not 0/);
  assert.throws(() => resolveSettings({ rpcPort: 57132 }), /lsp\.port must differ from rpcPort/);
});

test("an address without a port, or a port that is not a port, is an error", () => {
  assert.throws(() => resolveSettings({ sclang: "nowhere" }), /sclang must be "host:port"/);
  assert.throws(() => resolveSettings({ rpcPort: 0 }), /rpcPort must be a port number/);
  assert.throws(() => resolveSettings({ rpcPort: "57131" as unknown as number }), /rpcPort must be a port number/);
});

test("an address has a host and a port, and anything else is an error", () => {
  assert.deepEqual(parseAddress("127.0.0.1:57130"), { host: "127.0.0.1", port: 57130 });
  assert.throws(() => parseAddress("127.0.0.1"), /sclang must be "host:port", not "127\.0\.0\.1"/);
  assert.throws(() => parseAddress("127.0.0.1:70000"), /sclang must be "host:port"/);
  assert.throws(() => parseAddress(57120 as unknown as string), /sclang must be "host:port", not 57120/);
});
