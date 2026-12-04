import { createRsbuild, loadConfig, type RsbuildPlugin } from "@rsbuild/core";
import { startBridge, type Bridge } from "./bridge.ts";
import { parseAddress, resolveSettings, SETTINGS, type Settings } from "./settings.ts";

const CALLER = "sclang-rpc-bridge";

/** The settings that the plugin in `cwd` exposes in its rsbuild.config.ts. Without that file, the defaults. */
export async function readSettings(cwd: string): Promise<Settings> {
  const loaded = await loadConfig({ cwd });
  if (!loaded.filePath) return resolveSettings();
  let read: (() => Partial<Settings> | undefined) | undefined;
  const rsbuild = await createRsbuild({ cwd, config: loaded, callerName: CALLER });
  rsbuild.addPlugins([
    {
      name: "sclang-rpc-bridge:settings",
      setup(api) {
        read = () => api.useExposed<Partial<Settings>>(SETTINGS);
      },
    },
  ]);
  await rsbuild.initConfigs();
  return resolveSettings(read?.());
}

/** The Rsbuild plugin that runs a bridge, with the settings that the plugin exposes, while the dev server runs. */
function bridgePlugin(onBridge: (bridge: Bridge, settings: Settings) => void): RsbuildPlugin {
  let running: Bridge | undefined;
  return {
    name: "sclang-rpc-bridge:bridge",
    setup(api) {
      api.onBeforeStartDevServer(async () => {
        const settings = resolveSettings(api.useExposed<Partial<Settings>>(SETTINGS));
        running = await startBridge({ sclang: parseAddress(settings.sclang)!, wsPort: settings.wsPort });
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
  urls: string[];
  /** Closes the dev server, and the bridge with it. */
  close(): Promise<void>;
}

/**
 * Starts the Rsbuild dev server of the plugin in `cwd`, with its own rsbuild.config.ts. With `bridge`, a bridge
 * starts before the server, and `onBridge` gets it.
 */
export async function startDev(
  cwd: string,
  bridge: boolean,
  onBridge: (bridge: Bridge, settings: Settings) => void = () => {},
): Promise<Dev> {
  const rsbuild = await createRsbuild({ cwd, config: await loadConfig({ cwd }), loadEnv: true, callerName: CALLER });
  if (bridge) rsbuild.addPlugins([bridgePlugin(onBridge)]);
  const { urls, server } = await rsbuild.startDevServer();
  return { urls, close: () => server.close() };
}
