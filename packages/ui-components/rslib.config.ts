import { pluginReact } from "@rsbuild/plugin-react";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";
import { defineConfig } from "@rslib/core";

export default defineConfig({
  lib: [{ format: "esm", bundle: false, dts: true }],
  plugins: [pluginReact(), pluginTailwindcss()],
  // The default target, node, emits no CSS.
  output: { target: "web" },
  source: {
    // The pages alone take fonts.css from src, so their bundler resolves the fonts.
    entry: { index: ["./src/**", "!./src/fonts.css", "!./src/**/*.md"] },
    tsconfigPath: "./tsconfig.build.json",
  },
});
