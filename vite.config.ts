import { defineConfig, type EnvironmentModuleNode, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;

/** Modules that start the VS Code services or the language client: they must run once per page. */
const ONCE = ["/src/editor/services.ts", "/src/lsp/client.ts"];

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

export default defineConfig(() => ({
  plugins: [react(), reloadOnce()],
  // Keeps the Rust errors of tauri dev on the screen.
  clearScreen: false,
  server: {
    // The devUrl of src-tauri/tauri.conf.json.
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
