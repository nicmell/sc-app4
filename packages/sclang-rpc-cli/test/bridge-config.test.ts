import assert from "node:assert/strict";

import { test } from "@rstest/core";
import { DEFAULT_SETTINGS } from "sclang-rpc-bridge";

import { readBridgeConfig } from "../src/bridge-config.ts";

import { temporaryFolder, writeFiles } from "./helpers.ts";

test("an unknown key of bridge.config.json, such as wsport, is an error, instead of the default port", () => {
  const root = writeFiles(temporaryFolder("bridge-config"), {
    "bridge.config.json": JSON.stringify({ wsport: 4000 }),
  });
  assert.throws(() => readBridgeConfig(root));
});

test("a plugin without bridge.config.json gets the default settings of the bridge", () => {
  assert.deepEqual(
    readBridgeConfig(temporaryFolder("bridge-config")),
    DEFAULT_SETTINGS,
  );
});
