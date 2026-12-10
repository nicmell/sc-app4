import { errorMessage } from "sclang-rpc";
import {
  logBridge,
  parseAddress,
  resolveSettings,
  startBridge,
} from "sclang-rpc-bridge";

import type { RsbuildPlugin } from "@rsbuild/core";
import type { Bridge, Settings } from "sclang-rpc-bridge";

/** The options of pluginBridge: the UDP address of sclang, and the port of the WebSocket on 127.0.0.1. */
export type PluginBridgeOptions = Partial<Settings>;

/**
 * The Rsbuild plugin of the page of a plugin alone, for define.app(): it defines SCLANG_RPC_URL, the URL of the
 * bridge, and runs that bridge while the dev server runs. A missing option takes its default. Throws on an option
 * that is not valid.
 */
export function pluginBridge(options: PluginBridgeOptions = {}): RsbuildPlugin {
  let settings: Settings;
  try {
    settings = resolveSettings(options);
  } catch (error) {
    throw new Error(`pluginBridge: ${errorMessage(error)}`, { cause: error });
  }
  let running: Bridge | undefined;
  return {
    name: "sclang-rpc-bridge:bridge",
    setup(api) {
      if (api.context.callerName === "rslib") {
        throw new Error(
          "pluginBridge serves the page alone: it goes in define.app(), not in define.lib()",
        );
      }
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) =>
        mergeRsbuildConfig(config, {
          source: {
            define: {
              SCLANG_RPC_URL: JSON.stringify(
                `ws://127.0.0.1:${settings.wsPort}`,
              ),
            },
          },
        }),
      );
      api.onAfterStartDevServer(async () => {
        running = await startBridge({
          sclang: parseAddress(settings.sclang),
          wsPort: settings.wsPort,
        });
        logBridge(running, settings.sclang, (line) => {
          api.logger.info(line);
        });
      });
      api.onCloseDevServer(async () => {
        await running?.close();
        running = undefined;
      });
    },
  };
}
