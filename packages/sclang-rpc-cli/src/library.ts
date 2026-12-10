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
  // loadConfig and the .env files take the mode from NODE_ENV, so it comes first.
  process.env["NODE_ENV"] ??= "production";
  const rslib = await createRslib({
    cwd: root,
    // A function, because createRslib loads the .env files before it calls it: rslib.config.ts then reads them.
    config: async () => {
      // Without a command, loadConfig takes process.argv[2], which is lib under the bin. The CLI of Rslib gives build.
      const loaded = await loadConfig({ cwd: root, command: "build" });
      if (loaded.filePath === null) {
        throw new Error(`${path.join(root, "rslib.config.ts")} does not exist`);
      }
      return {
        ...loaded,
        content: mergeRslibConfig(
          { output: { target: "web" } },
          loaded.content,
          { plugins: [pluginLibrary()] },
        ),
      };
    },
    loadEnv: true,
  });
  return await rslib.build({ watch });
}
