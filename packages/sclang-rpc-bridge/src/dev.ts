import type { RsbuildPlugin, StartDevServerOptions } from "@rsbuild/core";
import { startBridge, type Bridge } from "./bridge/bridge.ts";
import { readSettings } from "./rstack/config.ts";
import { createPluginRsbuild } from "./page.ts";
import { parseAddress, type Settings } from "./bridge/settings.ts";

/** The Rsbuild plugin that runs a bridge, with the settings of plugin.config.ts, while the dev server runs. */
function bridgePlugin(root: string, onBridge: (bridge: Bridge, settings: Settings) => void): RsbuildPlugin {
  let running: Bridge | undefined;
  return {
    name: "sclang-rpc-bridge:bridge",
    setup(api) {
      api.onBeforeStartDevServer(async () => {
        const settings = await readSettings(root);
        running = await startBridge({ sclang: parseAddress(settings.sclang), wsPort: settings.wsPort });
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
 * server and starts it again, with the bridge.
 */
export async function startDev(
  cwd: string,
  bridge: boolean,
  onBridge: (bridge: Bridge, settings: Settings) => void = () => {},
): Promise<Dev> {
  let server: { close(): Promise<void> } | undefined;
  const start = async (options?: StartDevServerOptions) => {
    const rsbuild = await createPluginRsbuild(cwd, "dev", {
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
