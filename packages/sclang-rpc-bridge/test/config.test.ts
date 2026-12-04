import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CONFIG_FILE, configPath, DEFAULT_SCLANG, DEFAULT_WS_PORT, parseAddress, readConfig } from "../src/config.ts";

const emptyDir = () => mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-config-"));

test("a missing file gives the defaults and is not created", () => {
  const file = path.join(emptyDir(), CONFIG_FILE);
  assert.deepEqual(readConfig(file), { sclang: DEFAULT_SCLANG, wsPort: DEFAULT_WS_PORT });
  assert.equal(existsSync(file), false);
});

test("a missing key takes its default, and the file stays as it is", () => {
  const file = path.join(emptyDir(), CONFIG_FILE);
  const text = JSON.stringify({ wsPort: 4000, theme: "dark" });
  writeFileSync(file, text);
  assert.deepEqual(readConfig(file), { sclang: DEFAULT_SCLANG, wsPort: 4000 });
  assert.equal(readFileSync(file, "utf8"), text);
});

test("an invalid file gives an error with its path", () => {
  const file = path.join(emptyDir(), CONFIG_FILE);
  writeFileSync(file, '{ "sclang": ');
  assert.throws(() => readConfig(file), (error: Error) => error.message.startsWith(`${file}: `));
  writeFileSync(file, JSON.stringify({ sclang: "nowhere" }));
  assert.throws(() => readConfig(file), /sclang must be "host:port"/);
  writeFileSync(file, JSON.stringify({ wsPort: "57131" }));
  assert.throws(() => readConfig(file), /wsPort must be a port number/);
});

test("the file is --config, else sclang-rpc-bridge.json in the folder", () => {
  assert.equal(configPath(undefined, "/plugin"), path.join("/plugin", CONFIG_FILE));
  assert.equal(configPath("other.json", "/plugin"), "/plugin/other.json");
  assert.equal(configPath("/tmp/a.json", "/plugin"), "/tmp/a.json");
});

test("an address has a host and a port", () => {
  assert.deepEqual(parseAddress("127.0.0.1:57130"), { host: "127.0.0.1", port: 57130 });
  assert.equal(parseAddress("127.0.0.1"), undefined);
  assert.equal(parseAddress("127.0.0.1:70000"), undefined);
});
