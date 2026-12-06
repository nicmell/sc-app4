import assert from "node:assert/strict";
import { test } from "node:test";
import { SDK_VERSION } from "sclang-rpc-bridge/plugin";
import { checkManifest } from "./manifest.ts";

const entry = { id: "example", url: "http://127.0.0.1:57131/plugins/example/" };

test("the manifest gives the URL of the library, in the folder of the plugin", () => {
  const url = checkManifest(entry, { id: "example", sdkVersion: SDK_VERSION, entry: "index.js" });
  assert.equal(url.href, "http://127.0.0.1:57131/plugins/example/index.js");
});

test("a library built for another version of the contract stops before its code runs", () => {
  const app = `and the app has version ${SDK_VERSION}`;
  assert.throws(() => checkManifest(entry, { id: "example", sdkVersion: 3, entry: "index.js" }), new RegExp(`example is built for version 3 of the contract, ${app}`));
  assert.throws(() => checkManifest(entry, { id: "example", entry: "index.js" }), new RegExp(`example is built for no version of the contract, ${app}`));
});

test("the manifest of another plugin, or one without an entry, is an error", () => {
  assert.throws(() => checkManifest(entry, { id: "other", sdkVersion: SDK_VERSION, entry: "index.js" }), /the folder example holds the plugin other/);
  assert.throws(() => checkManifest(entry, { id: "example", sdkVersion: SDK_VERSION }), /the manifest of example names no entry/);
});
