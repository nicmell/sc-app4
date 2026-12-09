import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";

// The demo page of the components, from their sources.
export default defineConfig({
  plugins: [pluginReact(), pluginTailwindcss()],
  source: {
    entry: { index: "./example/main.tsx" },
    tsconfigPath: "./tsconfig.json",
  },
  html: { template: "./example/index.html" },
  resolve: { conditionNames: ["source", "..."] },
  server: { port: 3002, strictPort: true },
  // Rsbuild empties its folder before a build, and dist holds the library.
  output: { distPath: { root: "dist/example" } },
});
