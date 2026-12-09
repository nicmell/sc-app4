import { defineConfig } from "@rstest/core";

export default defineConfig({
  include: ["test/sclang/*.test.ts"],
  pool: { maxWorkers: 4 },
  // A recompile in rpc.test.ts waits up to 60 s, then up to 60 s for hello.
  testTimeout: 120_000,
});
