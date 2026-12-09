import { defineProject } from "@rstest/core";

export default defineProject({
  include: ["test/**/*.test.ts"],
  // Without it, the tests take sclang-rpc from its dist.
  resolve: { conditionNames: ["source", "..."] },
  testTimeout: 30_000,
});
