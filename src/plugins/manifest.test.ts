import assert from "node:assert/strict";

import { test } from "@rstest/core";
import { SDK_VERSION } from "sclang-rpc-cli/plugin";

import { checkCatalog, checkManifest } from "./manifest.ts";

const entry = { id: "example", url: "http://127.0.0.1:57131/plugins/example/" };

/**
 * The mf-manifest.json of the plugin `example`, built for the contract of the app, with `scApp` over its data for the
 * app and `more` over the rest.
 */
function manifest(
  scApp: Record<string, unknown> = {},
  more: Record<string, unknown> = {},
) {
  return {
    id: "example",
    name: "example",
    metaData: {
      name: "example",
      globalName: "__sc_app_plugin_example",
      publicPath: "auto",
      scApp: {
        sdkVersion: SDK_VERSION,
        includePaths: [],
        widgets: { "example.freq": { slot: "panel", title: "Freq" } },
        ...scApp,
      },
    },
    exposes: [{ id: "example:example.freq", name: "example.freq" }],
    ...more,
  };
}

test("the manifest gives the widgets of its data for the app, with their slots and titles", () => {
  assert.deepEqual(checkManifest(entry, manifest()), {
    "example.freq": { slot: "panel", title: "Freq" },
  });
});

test("a library built for another version of the contract stops before its code runs", () => {
  assert.throws(() => checkManifest(entry, manifest({ sdkVersion: 3 })));
  assert.throws(() =>
    checkManifest(entry, manifest({ sdkVersion: undefined })),
  );
  assert.throws(() =>
    checkManifest(entry, manifest({}, { metaData: { name: "example" } })),
  );
});

test("the manifest of another plugin, one without widgets, or a widget without a title, is an error", () => {
  for (const [scApp, more] of [
    [{}, { name: "other" }],
    [{ widgets: undefined }, {}],
    [{ widgets: { "example.freq": { slot: "panel" } } }, {}],
  ]) {
    assert.throws(
      () => checkManifest(entry, manifest(scApp, more)),
      Error,
      JSON.stringify([scApp, more]),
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
