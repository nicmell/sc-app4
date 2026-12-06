import {
  createRsbuild,
  loadConfig,
  mergeRsbuildConfig,
  type RestartFn,
  type RsbuildConfig,
  type RsbuildPlugin,
  type StartDevServerOptions,
} from "@rsbuild/core";
import { startBridge, type Bridge } from "./bridge.ts";
import { parseAddress, readSettings, type Settings } from "./settings.ts";

const CALLER = "sclang-rpc-bridge";

/** The Rsbuild of the plugin in `cwd`, from its own rsbuild.config.ts for `command`, with `override` merged over it. */
export async function createPluginRsbuild(
  cwd: string,
  command: "dev" | "build",
  { override = {}, restart }: { override?: RsbuildConfig; restart?: RestartFn } = {},
) {
  // As in the CLI of Rsbuild: loadConfig and the .env files take the mode from NODE_ENV.
  process.env.NODE_ENV ||= command === "build" ? "production" : "development";
  const loaded = await loadConfig({ cwd, command });
  return createRsbuild({
    cwd,
    config: { ...loaded, content: mergeRsbuildConfig(loaded.content, override) },
    loadEnv: true,
    callerName: CALLER,
    restart,
  });
}

/** The Rsbuild plugin that runs a bridge, with the settings of plugin.config.ts, while the dev server runs. */
function bridgePlugin(root: string, onBridge: (bridge: Bridge, settings: Settings) => void): RsbuildPlugin {
  let running: Bridge | undefined;
  return {
    name: "sclang-rpc-bridge:bridge",
    setup(api) {
      api.onBeforeStartDevServer(async () => {
        const settings = await readSettings(root);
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
