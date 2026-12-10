import { pluginReact } from "@rsbuild/plugin-react";
import { pluginTypeCheck } from "@rsbuild/plugin-type-check";
import { defineConfig } from "@rslib/core";

export default defineConfig({
  source: { tsconfigPath: "./tsconfig.app.json" },
  plugins: [pluginReact(), pluginTypeCheck()],
});
