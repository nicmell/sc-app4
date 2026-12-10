import path from "node:path";

import {
  createRsbuild,
  loadConfig as loadRsbuildConfig,
  mergeRsbuildConfig,
} from "@rsbuild/core";
import {
  createRslib,
  loadConfig as loadRslibConfig,
  mergeRslibConfig,
} from "@rslib/core";

import { BRIDGE_CONFIG, readBridgeConfig } from "./bridge-config.ts";
import { loadPlugin, PLUGIN_CONFIG } from "./plugin-config.ts";
import { pluginBridge } from "./rsbuild/bridge.ts";
import {
  LIBRARY_TARGET,
  pluginLibrary,
  remoteLibrary,
} from "./rsbuild/library.ts";
import { widgetModules } from "./widgets.ts";

import type {
  LoadConfigOptions,
  LoadConfigResult,
  RestartFn,
  RsbuildInstance,
  StartDevServerOptions,
} from "@rsbuild/core";

/** The dev server or the watch build that a command leaves running. */
export interface Running {
  /** Closes the dev server that runs now, also after a restart, with its bridge, or stops the watch build. */
  close: () => Promise<void>;
}

/** Sets NODE_ENV to `mode`, unless it is set: loadConfig and the .env files take the mode from it. */
function defaultNodeEnv(mode: "development" | "production"): void {
  process.env["NODE_ENV"] ??= mode;
}

/**
 * The `config` function of createRsbuild or createRslib: it loads the configuration file `file` of the plugin in `root`
 * for `command` with `load`, and puts `extend` over its content. A function, because createRsbuild and createRslib load
 * the .env files before they call it: the file then reads them, as under the CLIs of Rsbuild and Rslib. Its call
 * throws when the plugin has no such file.
 */
function configLoader<Config>(
  { root, file, command }: { root: string; file: string; command: string },
  load: (options: LoadConfigOptions) => Promise<LoadConfigResult<Config>>,
  extend: (content: Config) => Config | Promise<Config>,
): () => Promise<LoadConfigResult<Config>> {
  return async () => {
    const loaded = await load({ cwd: root, command });
    if (loaded.filePath === null) {
      throw new Error(`${path.join(root, file)} does not exist`);
    }
    return { ...loaded, content: await extend(loaded.content) };
  };
}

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
  defaultNodeEnv(command === "dev" ? "development" : "production");
  const settings = readBridgeConfig(root);
  const rsbuild = await createRsbuild({
    cwd: root,
    loadEnv: true,
    config: configLoader(
      { root, file: "rsbuild.config.ts", command },
      loadRsbuildConfig,
      (content) =>
        mergeRsbuildConfig(content, {
          dev: {
            watchFiles: [
              { paths: path.join(root, BRIDGE_CONFIG), type: "restart" },
            ],
          },
        }),
    ),
    ...(restart === undefined ? {} : { restart }),
  });
  rsbuild.addPlugins([pluginBridge(settings)]);
  return rsbuild;
}

/**
 * Starts the dev server of the page of the plugin in `root`, with the bridge of its bridge.config.json. A change of
 * rsbuild.config.ts, of a file that it imports, or of bridge.config.json restarts both. Throws when the start fails.
 */
export async function startDev(root: string): Promise<Running> {
  let server: Running | undefined;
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

/**
 * Builds the library of the plugin in `root` in dist/lib, a remote of Module Federation with an expose per widget of
 * its plugin.config.ts, with its rslib.config.ts, remoteLibrary and pluginLibrary. The target is that of pluginLibrary,
 * unless rslib.config.ts names another, which pluginLibrary refuses. With `watch`, it builds again at each change of a
 * file of the plugin. Throws when the plugin has no rslib.config.ts, when that file sets lib, on a plugin.config.ts
 * that is not valid or has no widget, and, without `watch`, on a build that fails.
 */
export async function buildLibrary(
  root: string,
  { watch = false }: { watch?: boolean } = {},
): Promise<Running> {
  defaultNodeEnv("production");
  const rslib = await createRslib({
    cwd: root,
    loadEnv: true,
    config: configLoader(
      // Without a command, loadConfig takes process.argv[2], which is lib under the bin. The CLI of Rslib gives build.
      { root, file: "rslib.config.ts", command: "build" },
      loadRslibConfig,
      async (content) => {
        if (content.lib !== undefined) {
          throw new Error(
            "rslib.config.ts sets lib: sclang-rpc-cli lib builds the one library of the plugin, so remove lib",
          );
        }
        const plugin = await loadPlugin(root);
        const file = path.join(root, PLUGIN_CONFIG);
        const modules = await widgetModules(file, plugin.widgets);
        if (modules.length === 0) {
          throw new Error(
            `${file}: widgets holds no widget, and a library needs one`,
          );
        }
        return mergeRslibConfig(
          { output: { target: LIBRARY_TARGET } },
          content,
          {
            lib: [remoteLibrary(plugin, modules)],
            plugins: [pluginLibrary(plugin)],
          },
        );
      },
    ),
  });
  return await rslib.build({ watch });
}
