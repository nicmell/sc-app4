import { pluginReact } from "@rsbuild/plugin-react";
import { defineProject } from "@rstest/core";

export default defineProject({
  plugins: [pluginReact()],
  include: ["test/**/*.test.{ts,tsx}"],
  testEnvironment: "happy-dom",
  // Why source comes first: docs/development.md, Tests.
  resolve: { conditionNames: ["source", "..."] },
});
