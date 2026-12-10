import assert from "node:assert/strict";

import { test } from "@rstest/core";
import { SDK_VERSION } from "sclang-rpc-cli/plugin";

import { checkCatalog, checkManifest } from "./manifest.ts";

const entry = { id: "example", url: "http://127.0.0.1:57131/plugins/example/" };

/** The manifest of the plugin `example`, built for the contract of the app, with `more` over it. */
function manifest(more: Record<string, unknown> = {}) {
  return {
    id: "example",
    sdkVersion: SDK_VERSION,
    includePaths: [],
    widgets: {
      "example.freq": { slot: "panel", title: "Freq", entry: "widget-0.js" },
    },
    ...more,
  };
}

test("the manifest gives the URL of the entry of each widget, in the folder of the plugin", () => {
  assert.equal(
    checkManifest(entry, manifest())["example.freq"]?.url,
    "http://127.0.0.1:57131/plugins/example/widget-0.js",
  );
});

test("a library built for another version of the contract stops before its code runs", () => {
  assert.throws(() => checkManifest(entry, manifest({ sdkVersion: 3 })));
  assert.throws(() =>
    checkManifest(entry, manifest({ sdkVersion: undefined })),
  );
});

test("the manifest of another plugin, one without widgets, or a widget without an entry, is an error", () => {
  for (const more of [
    { id: "other" },
    { widgets: undefined },
    { widgets: { "example.freq": { slot: "panel", title: "Freq" } } },
  ]) {
    assert.throws(
      () => checkManifest(entry, manifest(more)),
      Error,
      JSON.stringify(more),
    );
  }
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
