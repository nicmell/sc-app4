import path from "node:path";

import { createRslib, loadConfig, mergeRslibConfig } from "@rslib/core";

import { pluginLibrary } from "./rsbuild/library.ts";

/** A build of the library of a plugin. */
export interface Library {
  /** Stops the watch of a watch build. */
  close: () => Promise<void>;
}

/**
 * Builds the library of the plugin in `root` in dist/lib, with its rslib.config.ts and pluginLibrary. The target is web
 * unless rslib.config.ts names another, which pluginLibrary refuses. With `watch`, it builds again at each change of a
 * file of the plugin. Throws when the plugin has no rslib.config.ts, and, without `watch`, on a build that fails.
 */
export async function buildLibrary(
  root: string,
  { watch = false }: { watch?: boolean } = {},
): Promise<Library> {
  // As in the CLI of Rslib: loadConfig and the .env files take the mode from NODE_ENV.
  process.env["NODE_ENV"] ??= "production";
  const loaded = await loadConfig({ cwd: root });
  if (loaded.filePath === null) {
    throw new Error(`${path.join(root, "rslib.config.ts")} does not exist`);
  }
  const rslib = await createRslib({
    cwd: root,
    config: {
      ...loaded,
      content: mergeRslibConfig({ output: { target: "web" } }, loaded.content, {
        plugins: [pluginLibrary()],
      }),
    },
    loadEnv: true,
  });
  return await rslib.build({ watch });
}
