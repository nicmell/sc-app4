import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginSclangRpc } from "sclang-rpc-bridge/rsbuild";
import plugin from "./plugin.config.ts";

export default defineConfig({
  plugins: [pluginReact(), pluginSclangRpc(plugin)],
  html: { template: "./index.html" },
  server: { port: 3001, strictPort: true },
  tools: {
    rspack: {
      // The packages of sc-app are links to packages/. Through the real path, their imports would come from the
      // node_modules of sc-app, and the hooks of sclang-rpc/react would run on a second copy of React.
      resolve: { symlinks: false },
    },
  },
});
