import { defineProject } from "@rstest/core";

export default defineProject({
  include: ["test/**/*.test.ts"],
  // Why source comes first: docs/development.md, Tests.
  resolve: { conditionNames: ["source", "..."] },
  testTimeout: 30_000,
});
