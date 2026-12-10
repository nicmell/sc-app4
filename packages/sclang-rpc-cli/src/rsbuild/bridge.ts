import { logBridge, parseAddress, startBridge } from "sclang-rpc-bridge";

import type { RsbuildPlugin } from "@rsbuild/core";
import type { Bridge, Settings } from "sclang-rpc-bridge";

/**
 * The Rsbuild plugin of the page of a plugin alone: it defines SCLANG_RPC_URL, the URL of the bridge of `settings`, and
 * runs that bridge while the dev server runs.
 */
export function pluginBridge(settings: Settings): RsbuildPlugin {
  let running: Bridge | undefined;
  return {
    name: "sclang-rpc-cli:bridge",
    setup(api) {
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
