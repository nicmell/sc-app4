import { defineConfig } from "@rslib/core";

export default defineConfig({
  // Bundleless: index and node share one copy of each module, so their classes stay the same.
  lib: [{ format: "esm", bundle: false, dts: true }],
  source: {
    entry: { index: ["./src/**"] },
    tsconfigPath: "./tsconfig.build.json",
  },
});
