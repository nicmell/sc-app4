import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginSclangRpc } from "sclang-rpc-plugin/rsbuild";
import plugin from "./plugin.config.ts";

export default defineConfig({
  plugins: [pluginReact(), pluginSclangRpc(plugin)],
  html: { template: "./index.html" },
  server: { port: 3001, strictPort: true },
  tools: {
    rspack: {
      // The packages of sc-app are links to packages/. Through the real path, their imports would come from the
      // node_modules of sc-app, and a second copy of the Module Federation runtime has no instance.
      resolve: { symlinks: false },
    },
  },
});
