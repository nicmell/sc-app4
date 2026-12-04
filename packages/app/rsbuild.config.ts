import { defineConfig, type HtmlTag } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginScAppHost } from "sc-app-plugin/federation";
import { configPath, loadConfig } from "sclang-rpc-bridge/config";

/**
 * The script that gives the pages of the dev server the bridge of the configuration (SCLANG_RPC_CONFIG, or the
 * .dev.json of sclang-rpc-bridge). A page in the Tauri window already has the bridge of the app.
 */
function bridgeScript(): HtmlTag {
  const config = loadConfig(configPath([]));
  const bridge = { url: `ws://127.0.0.1:${config.wsPort}` };
  return { tag: "script", children: `window.__SCLANG_RPC__ ??= ${JSON.stringify(bridge)};`, head: true, append: false };
}

export default defineConfig(({ command }) => ({
  plugins: [pluginReact(), pluginScAppHost("sc_app")],
  source: { entry: { index: "./src/main.tsx" } },
  html: { template: "./index.html", tags: command === "dev" ? [bridgeScript()] : [] },
  resolve: { conditionNames: ["source", "..."] },
  output: {
    // @vscode/diff imports node:fs/promises only when it runs in Node.
    externals: { "node:fs/promises": "import node:fs/promises" },
    // The release app serves the example plugin from its own files. The plugin is minified already: a second
    // minification writes new .LICENSE.txt files over the copied ones.
    copy:
      command === "build"
        ? [{ from: "../sclang-rpc/example/dist", to: "plugins/example", info: { minimized: true } }]
        : [],
  },
  server: {
    // The devUrl of src-tauri/tauri.conf.json.
    port: 1420,
    strictPort: true,
  },
}));
