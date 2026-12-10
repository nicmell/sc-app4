import { defineConfig } from "@rslib/core";

export default defineConfig({
  // The entries are all under src/bridge: without outBase, the JS would go to dist/, and the types to dist/bridge/.
  lib: [{ format: "esm", bundle: false, dts: true, outBase: "./src" }],
  source: {
    entry: { index: ["./src/**"] },
    tsconfigPath: "./tsconfig.build.json",
  },
});
