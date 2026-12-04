import { pluginReact } from "@rsbuild/plugin-react";
import { defineConfig } from "@rslib/core";

export default defineConfig({
  lib: [{ format: "esm", bundle: false, dts: true }],
  plugins: [pluginReact()],
  source: {
    entry: { index: ["./src/**"] },
    tsconfigPath: "./tsconfig.build.json",
  },
});
