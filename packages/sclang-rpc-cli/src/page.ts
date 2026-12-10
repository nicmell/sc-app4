import path from "node:path";

import { createRsbuild, loadConfig } from "@rsbuild/core";

import { BRIDGE_CONFIG, readBridgeConfig } from "./bridge-config.ts";
import { pluginBridge } from "./rsbuild/bridge.ts";

import type {
  RestartFn,
  RsbuildInstance,
  StartDevServerOptions,
} from "@rsbuild/core";

/**
 * The Rsbuild of the page of the plugin in `root`, for `command`: its rsbuild.config.ts, with pluginBridge and the
 * settings of its bridge.config.json. With `restart`, a change of either file, or of a file that rsbuild.config.ts
 * imports, calls it. Throws when the plugin has no rsbuild.config.ts, and on a bridge.config.json that is not valid.
 */
async function createPageRsbuild(
  root: string,
  command: "dev" | "build",
  restart?: RestartFn,
): Promise<RsbuildInstance> {
  // loadConfig and the .env files take the mode from NODE_ENV, so it comes first.
  process.env["NODE_ENV"] ??= command === "dev" ? "development" : "production";
  const settings = readBridgeConfig(root);
  const rsbuild = await createRsbuild({
    cwd: root,
    // A function, because createRsbuild loads the .env files before it calls it: rsbuild.config.ts then reads them.
    config: async () => {
      const loaded = await loadConfig({ cwd: root, command });
      if (loaded.filePath === null) {
        throw new Error(
          `${path.join(root, "rsbuild.config.ts")} does not exist`,
        );
      }
      const { content } = loaded;
      return {
        ...loaded,
        content: {
          ...content,
          dev: {
            ...content.dev,
            watchFiles: [
              ...[content.dev?.watchFiles ?? []].flat(),
              { paths: path.join(root, BRIDGE_CONFIG), type: "restart" },
            ],
          },
        },
      };
    },
    loadEnv: true,
    ...(restart === undefined ? {} : { restart }),
  });
  rsbuild.addPlugins([pluginBridge(settings)]);
  return rsbuild;
}

/** The dev server of the page of a plugin, with its bridge. */
export interface Dev {
  /** Closes the dev server that runs now, also after a restart, with its bridge. */
  close: () => Promise<void>;
}

/**
 * Starts the dev server of the page of the plugin in `root`, with the bridge of its bridge.config.json. A change of
 * rsbuild.config.ts, of a file that it imports, or of bridge.config.json restarts both. Throws when the start fails.
 */
export async function startDev(root: string): Promise<Dev> {
  let server: { close: () => Promise<void> } | undefined;
  const start = async (options?: StartDevServerOptions): Promise<void> => {
    const rsbuild = await createPageRsbuild(root, "dev", async (context) => {
      await start(context.action === "dev" ? context.options : undefined);
      return true;
    });
    ({ server } = await rsbuild.startDevServer(options));
  };
  await start();
  return {
    close: async () => {
      await server?.close();
    },
  };
}

/** Builds the page of the plugin in `root` once, without a bridge. Throws on a build that fails. */
export async function buildPage(root: string): Promise<void> {
  const rsbuild = await createPageRsbuild(root, "build");
  const { close } = await rsbuild.build();
  await close();
}
