import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { readSettings } from "sclang-rpc-bridge/settings";
import { pluginSclangRpc } from "sclang-rpc-plugin/rsbuild";

export default defineConfig(async () => {
  const { wsPort } = await readSettings(process.cwd());
  return {
    plugins: [pluginReact(), pluginSclangRpc()],
    source: { define: { SCLANG_RPC_URL: JSON.stringify(`ws://127.0.0.1:${wsPort}`) } },
    html: { template: "./index.html" },
    server: { port: 3001, strictPort: true },
    tools: {
      rspack: {
        // The packages of sc-app are links to packages/. Through the real path, their imports would come from the
        // node_modules of sc-app, and a second copy of the Module Federation runtime has no instance.
        resolve: { symlinks: false },
      },
    },
  };
});
