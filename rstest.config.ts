import { withRsbuildConfig } from "@rstest/adapter-rsbuild";
import { defineConfig, defineInlineProject } from "@rstest/core";

export default defineConfig({
  projects: [
    "packages/sclang-rpc",
    "packages/sclang-rpc-bridge",
    "packages/sclang-rpc-cli",
    "packages/ui-components",
    defineInlineProject({
      name: "app",
      extends: withRsbuildConfig(),
      include: ["src/**/*.test.{ts,tsx}"],
      testEnvironment: "happy-dom",
    }),
    defineInlineProject({
      name: "scripts",
      include: ["scripts/**/*.test.ts"],
      testEnvironment: "node",
    }),
  ],
});
