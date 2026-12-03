import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { configPath, DEFAULT_SCLANG, DEFAULT_WS_PORT, DEV_CONFIG, loadConfig, parseAddress, TCP_DEFAULT_SCLANG } from "../../scripts/config.ts";

const emptyDir = () => mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-config-"));

test("a missing file is created with the defaults and a random token", () => {
  const file = path.join(emptyDir(), "nested", "config.json");
  const config = loadConfig(file);
  assert.deepEqual([config.sclang, config.wsPort], [DEFAULT_SCLANG, DEFAULT_WS_PORT]);
  assert.match(config.token, /^[0-9a-f]{32}$/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), config);
  assert.deepEqual(loadConfig(file), config);
  assert.notEqual(loadConfig(path.join(emptyDir(), "config.json")).token, config.token);
});

test("the missing keys are added and the other keys stay", () => {
  const file = path.join(emptyDir(), "config.json");
  writeFileSync(file, JSON.stringify({ sclangPath: "/x/sclang", wsPort: 4000 }));
  const config = loadConfig(file);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { sclangPath: "/x/sclang", wsPort: 4000, sclang: DEFAULT_SCLANG, token: config.token });
});

test("the TCP default of sclang becomes the UDP default, and another address stays", () => {
  const file = path.join(emptyDir(), "config.json");
  writeFileSync(file, JSON.stringify({ sclang: TCP_DEFAULT_SCLANG, wsPort: 4000, token: "t" }));
  assert.equal(loadConfig(file).sclang, DEFAULT_SCLANG);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).sclang, DEFAULT_SCLANG);
  writeFileSync(file, JSON.stringify({ sclang: "127.0.0.1:57999", wsPort: 4000, token: "t" }));
  assert.equal(loadConfig(file).sclang, "127.0.0.1:57999");
});

test("an invalid file gives an error with its path", () => {
  const file = path.join(emptyDir(), "config.json");
  writeFileSync(file, '{ "sclang": ');
  assert.throws(() => loadConfig(file), (error: Error) => error.message.startsWith(`${file}: `));
  writeFileSync(file, JSON.stringify({ sclang: "nowhere" }));
  assert.throws(() => loadConfig(file), /sclang must be "host:port"/);
});

test("the file comes from --config, then SCLANG_RPC_CONFIG, then the package", () => {
  assert.equal(configPath(["--config", "/tmp/a.json"]), "/tmp/a.json");
  const saved = process.env.SCLANG_RPC_CONFIG;
  process.env.SCLANG_RPC_CONFIG = "/tmp/b.json";
  assert.equal(configPath([]), "/tmp/b.json");
  delete process.env.SCLANG_RPC_CONFIG;
  assert.equal(configPath([]), DEV_CONFIG);
  if (saved !== undefined) process.env.SCLANG_RPC_CONFIG = saved;
});

test("an address has a host and a port", () => {
  assert.deepEqual(parseAddress("127.0.0.1:57130"), { host: "127.0.0.1", port: 57130 });
  assert.equal(parseAddress("127.0.0.1"), undefined);
  assert.equal(parseAddress("127.0.0.1:70000"), undefined);
});
