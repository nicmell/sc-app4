import { createRsbuild, loadConfig, mergeRsbuildConfig, type RestartFn, type RsbuildConfig } from "@rsbuild/core";

const CALLER = "sclang-rpc-bridge";

/**
 * The rsbuild.config.ts of the plugin in `cwd`, the configuration of its page, loaded for `command`. Without that
 * file, an empty configuration.
 */
export async function loadPageConfig(cwd: string, command: "dev" | "build") {
  // As in the CLI of Rsbuild: loadConfig and the .env files take the mode from NODE_ENV.
  process.env.NODE_ENV ||= command === "build" ? "production" : "development";
  return loadConfig({ cwd, command });
}

/** The Rsbuild of the page of the plugin in `cwd`, from its rsbuild.config.ts for `command`, with `override` over it. */
export async function createPluginRsbuild(
  cwd: string,
  command: "dev" | "build",
  { override = {}, restart }: { override?: RsbuildConfig; restart?: RestartFn } = {},
) {
  const loaded = await loadPageConfig(cwd, command);
  return createRsbuild({
    cwd,
    config: { ...loaded, content: mergeRsbuildConfig(loaded.content, override) },
    loadEnv: true,
    callerName: CALLER,
    restart,
  });
}
