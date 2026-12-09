import { defineProject } from "@rstest/core";

export default defineProject({
  include: ["test/unit/**/*.test.ts"],
  testTimeout: 30_000,
});
