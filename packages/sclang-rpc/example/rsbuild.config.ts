import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginScAppRemote } from "sc-app-plugin/federation";

export default defineConfig({
  plugins: [pluginReact(), pluginScAppRemote("sc_app_example")],
  resolve: { conditionNames: ["source", "..."] },
  server: { port: 3001, strictPort: true },
  // main.scd enters the bundle as text.
  tools: { rspack: { module: { rules: [{ test: /\.scd$/, type: "asset/source" }] } } },
});
