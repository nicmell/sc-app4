import { pluginReact } from "@rsbuild/plugin-react";
import { pluginTypeCheck } from "@rsbuild/plugin-type-check";
import { define } from "rstack";
import { defineInlineProject } from "rstack/test";
import { pluginBridge, pluginLibrary } from "sclang-rpc-bridge/rstack";

define.app({
  plugins: [
    pluginReact(),
    pluginTypeCheck(),
    pluginBridge({ sclang: "127.0.0.1:57120", wsPort: 57131 }),
  ],
  html: { template: "./index.html" },
  source: { tsconfigPath: "./tsconfig.app.json" },
  server: { port: 3001, strictPort: true },
  output: { distPath: { root: "dist/frontend" } },
  tools: {
    rspack: {
      // The packages of sc-app are links to packages/. Through the real path, their imports would come from the
      // node_modules of sc-app, and the hooks of sclang-rpc/react would run on a second copy of React.
      resolve: { symlinks: false },
    },
  },
});

define.lib({
  output: { target: "web" },
  source: { tsconfigPath: "./tsconfig.app.json" },
  plugins: [pluginReact(), pluginLibrary()],
});

define.test({
  projects: [
    defineInlineProject({
      name: "unit",
      include: ["src/**/*.test.{ts,tsx}"],
      testEnvironment: "happy-dom",
    }),
    defineInlineProject({
      name: "sclang",
      include: ["test/**/*.test.ts"],
      testEnvironment: "node",
      // Each test starts sclang and boots scsynth.
      testTimeout: 120_000,
    }),
  ],
});
