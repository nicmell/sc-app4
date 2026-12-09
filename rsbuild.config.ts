import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./src/main.tsx" },
    tsconfigPath: "./tsconfig.app.json",
  },
  html: { template: "./index.html" },
  resolve: { conditionNames: ["source", "..."] },
  output: {
    // @vscode/diff imports node:fs/promises only when it runs in Node.
    externals: { "node:fs/promises": "import node:fs/promises" },
  },
  server: {
    // The devUrl of src-tauri/tauri.conf.json.
    port: 1420,
    strictPort: true,
  },
  // A lazy chunk of an import() of main.tsx reloads the page at its first load, and each load starts sclang again.
  dev: { lazyCompilation: false },
});
