import type { RsbuildPlugin, StartDevServerOptions } from "@rsbuild/core";
import { bridgeOptions, startBridge, type Bridge } from "./bridge.ts";
import { readSettings } from "./config.ts";
import { createPluginRsbuild } from "./page.ts";
import type { Settings } from "./settings.ts";

/** The Rsbuild plugin that runs a bridge, with the settings of plugin.config.ts, while the dev server runs. */
function bridgePlugin(root: string, onBridge: (bridge: Bridge, settings: Settings) => void): RsbuildPlugin {
  let running: Bridge | undefined;
  return {
    name: "sclang-rpc-bridge:bridge",
    setup(api) {
      api.onBeforeStartDevServer(async () => {
        const settings = await readSettings(root);
        running = await startBridge(bridgeOptions(settings));
        onBridge(running, settings);
      });
      api.onCloseDevServer(async () => {
        await running?.close();
        running = undefined;
      });
    },
  };
}

export interface Dev {
  /** Closes the dev server that runs now, and its bridge. */
  close(): Promise<void>;
}

/**
 * Starts the Rsbuild dev server of the plugin in `cwd`, with its own rsbuild.config.ts. With `bridge`, a bridge
 * starts before the server, and `onBridge` gets it. When a file of the configuration changes, Rsbuild closes the
 * server and starts it again, with a new bridge: the sclang of the old bridge stops.
 */
export async function startDev(
  cwd: string,
  bridge: boolean,
  onBridge: (bridge: Bridge, settings: Settings) => void = () => {},
): Promise<Dev> {
  let server: { close(): Promise<void> } | undefined;
  const start = async (options?: StartDevServerOptions) => {
    const rsbuild = await createPluginRsbuild(cwd, "dev", {
      // The shortcuts of Rsbuild read a terminal on stdin, which the CLI writes to sclang.
      override: bridge ? { dev: { cliShortcuts: false } } : {},
      restart: async (context) => {
        await start(context.action === "dev" ? context.options : undefined);
        return true;
      },
    });
    if (bridge) rsbuild.addPlugins([bridgePlugin(cwd, onBridge)]);
    ({ server } = await rsbuild.startDevServer(options));
  };
  await start();
  return { close: async () => server?.close() };
}
