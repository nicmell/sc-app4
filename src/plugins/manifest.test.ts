import assert from "node:assert/strict";

import { test } from "@rstest/core";
import { SDK_VERSION } from "sclang-rpc-bridge/plugin";

import { checkCatalog, checkManifest } from "./manifest.ts";

const entry = { id: "example", url: "http://127.0.0.1:57131/plugins/example/" };

test("the manifest gives the URL of the library, in the folder of the plugin", () => {
  const url = checkManifest(entry, {
    id: "example",
    sdkVersion: SDK_VERSION,
    entry: "index.js",
  });
  assert.equal(url.href, "http://127.0.0.1:57131/plugins/example/index.js");
});

test("a library built for another version of the contract stops before its code runs", () => {
  assert.throws(() =>
    checkManifest(entry, { id: "example", sdkVersion: 3, entry: "index.js" }),
  );
  assert.throws(() =>
    checkManifest(entry, { id: "example", entry: "index.js" }),
  );
});

test("the manifest of another plugin, or one without an entry, is an error", () => {
  assert.throws(() =>
    checkManifest(entry, {
      id: "other",
      sdkVersion: SDK_VERSION,
      entry: "index.js",
    }),
  );
  assert.throws(() =>
    checkManifest(entry, { id: "example", sdkVersion: SDK_VERSION }),
  );
});

test("an answer that is not a list of { id, url } is an error", () => {
  for (const answer of [{}, [{ id: "a" }], [null], "example"]) {
    assert.throws(
      () => checkCatalog(answer, "http://x/plugins/"),
      Error,
      JSON.stringify(answer),
    );
  }
});
