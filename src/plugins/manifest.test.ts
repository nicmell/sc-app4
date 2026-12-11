import assert from "node:assert/strict";

import { test } from "@rstest/core";
import { SDK_VERSION } from "sclang-rpc-cli/plugin";

import { checkCatalog, checkManifest } from "./manifest.ts";

const entry = { id: "example", url: "http://127.0.0.1:57131/plugins/example/" };

/** The widget `example.freq` of the manifest, with one field of the type `type`. */
function freq(type = "number") {
  return {
    title: "Freq",
    fields: { freq: { type, label: "Frequency", min: 20 } },
    defaultProps: { freq: 440 },
  };
}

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
        widgets: { "example.freq": freq() },
        ...scApp,
      },
    },
    exposes: [{ id: "example:example.freq", name: "example.freq" }],
    ...more,
  };
}

test("the manifest gives the widgets of its data for the app, with their titles, fields and default props", () => {
  assert.deepEqual(checkManifest(entry, manifest()), {
    "example.freq": {
      title: "Freq",
      fields: { freq: { type: "number", label: "Frequency", min: 20 } },
      defaultProps: { freq: 440 },
    },
  });
});

test("refuses a manifest whose field has an unknown type", () => {
  assert.doesNotThrow(() =>
    checkManifest(entry, manifest({ widgets: { "example.freq": freq() } })),
  );
  assert.throws(() =>
    checkManifest(
      entry,
      manifest({ widgets: { "example.freq": freq("color") } }),
    ),
  );
});

test("refuses a manifest whose widget has a field or a default prop named id or layout", () => {
  for (const name of ["id", "layout"]) {
    for (const widget of [
      { ...freq(), fields: { [name]: { type: "text" } } },
      { ...freq(), defaultProps: { [name]: 5 } },
    ]) {
      assert.throws(
        () =>
          checkManifest(
            entry,
            manifest({ widgets: { "example.freq": widget } }),
          ),
        Error,
        JSON.stringify(widget),
      );
    }
  }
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
    [{ widgets: { "example.freq": { fields: {}, defaultProps: {} } } }, {}],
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
