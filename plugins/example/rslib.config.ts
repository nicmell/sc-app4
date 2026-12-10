import { pluginReact } from "@rsbuild/plugin-react";
import { defineConfig } from "@rslib/core";

export default defineConfig({
  source: { tsconfigPath: "./tsconfig.app.json" },
  plugins: [pluginReact()],
});
