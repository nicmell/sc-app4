import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginSclangRpcHost } from "sclang-rpc-plugin/rsbuild";

export default defineConfig(({ command }) => ({
  plugins: [pluginReact(), pluginSclangRpcHost({ name: "sc_app" })],
  source: { entry: { index: "./src/main.tsx" } },
  html: { template: "./index.html" },
  resolve: { conditionNames: ["source", "..."] },
  output: {
    // @vscode/diff imports node:fs/promises only when it runs in Node.
    externals: { "node:fs/promises": "import node:fs/promises" },
    // The release app serves the example plugin from its own files. The plugin is minified already: a second
    // minification writes new .LICENSE.txt files over the copied ones.
    copy:
      command === "build"
        ? [{ from: "plugins/example/dist", to: "plugins/example", info: { minimized: true } }]
        : [],
  },
  server: {
    // The devUrl of src-tauri/tauri.conf.json.
    port: 1420,
    strictPort: true,
  },
}));
