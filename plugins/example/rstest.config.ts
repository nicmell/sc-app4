import { withRsbuildConfig } from "@rstest/adapter-rsbuild";
import { defineConfig, defineInlineProject } from "@rstest/core";

export default defineConfig({
  projects: [
    defineInlineProject({
      name: "unit",
      extends: withRsbuildConfig(),
      include: ["src/**/*.test.{ts,tsx}"],
      testEnvironment: "happy-dom",
    }),
    defineInlineProject({
      name: "sclang",
      extends: withRsbuildConfig(),
      include: ["test/**/*.test.ts"],
      testEnvironment: "node",
      // Each test starts sclang and boots scsynth.
      testTimeout: 120_000,
    }),
  ],
});
