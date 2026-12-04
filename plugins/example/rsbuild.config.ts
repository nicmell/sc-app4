import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginScAppRemote } from "sc-app-plugin/federation";

export default defineConfig({
  plugins: [pluginReact(), pluginScAppRemote("sc_app_example")],
  server: { port: 3001, strictPort: true },
  tools: {
    rspack: {
      // The packages of sc-app are links to packages/. Through the real path, their imports would come from the
      // node_modules of sc-app, and a second copy of the Module Federation runtime has no instance.
      resolve: { symlinks: false },
      // main.scd enters the bundle as text.
      module: { rules: [{ test: /\.scd$/, type: "asset/source" }] },
    },
  },
});
