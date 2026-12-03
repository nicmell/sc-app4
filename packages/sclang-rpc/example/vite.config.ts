import { defineConfig, type EnvironmentModuleNode, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { configPath, loadConfig } from "sclang-rpc/config";

/** Modules that start the VS Code services, the connection or the language client: they must run once per page. */
const ONCE = ["/src/editor/services.ts", "/src/connection.ts", "/src/lsp.ts"];

/** Reloads the page instead of a hot update that would run a module of ONCE again. */
function reloadOnce(): Plugin {
  const reaches = (module: EnvironmentModuleNode, seen: Set<EnvironmentModuleNode>): boolean => {
    if (seen.has(module)) return false;
    seen.add(module);
    return ONCE.some((file) => module.file?.endsWith(file)) || [...module.importers].some((importer) => reaches(importer, seen));
  };
  return {
    name: "reload-once",
    hotUpdate({ modules }) {
      if (this.environment.name !== "client") return;
      const seen = new Set<EnvironmentModuleNode>();
      if (!modules.some((module) => reaches(module, seen))) return;
      this.environment.hot.send({ type: "full-reload" });
      return [];
    },
  };
}

/**
 * Puts the bridge of the configuration (SCLANG_RPC_CONFIG, or the .dev.json of sclang-rpc) in the
 * pages of the dev server. A page in the Tauri window already has the bridge of the app.
 */
function bridgeConfig(): Plugin {
  return {
    name: "sclang-rpc-bridge",
    apply: "serve",
    transformIndexHtml() {
      const config = loadConfig(configPath([]));
      const bridge = { url: `ws://127.0.0.1:${config.wsPort}`, token: config.token };
      return [{ tag: "script", children: `window.__SCLANG_RPC__ ??= ${JSON.stringify(bridge)};`, injectTo: "head-prepend" }];
    },
  };
}

export default defineConfig({
  plugins: [react(), reloadOnce(), bridgeConfig()],
  // Keeps the Rust errors of tauri dev on the screen.
  clearScreen: false,
  server: {
    // The devUrl of src-tauri/tauri.conf.json.
    port: 1420,
    strictPort: true,
  },
});
