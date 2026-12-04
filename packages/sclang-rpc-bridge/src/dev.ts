import { createRsbuild, loadConfig, type RsbuildPlugin } from "@rsbuild/core";
import { startBridge, type Bridge } from "./bridge.ts";
import { parseAddress, type Config } from "./config.ts";

/** The Rsbuild plugin that gives the pages of the dev server the bridge at `wsPort`. */
function bridgePage(wsPort: number): RsbuildPlugin {
  const script = `window.__SCLANG_RPC__ = ${JSON.stringify({ url: `ws://127.0.0.1:${wsPort}` })};`;
  return {
    name: "sclang-rpc-bridge:page",
    setup(api) {
      api.modifyHTMLTags(({ headTags, bodyTags }) => ({ headTags: [{ tag: "script", children: script }, ...headTags], bodyTags }));
    },
  };
}

export interface Dev {
  /** The bridge, unless dev started without it. */
  bridge?: Bridge;
  urls: string[];
  close(): Promise<void>;
}

/**
 * Starts the bridge of `config`, unless `bridge` is false, then the Rsbuild dev server of the plugin in `cwd`,
 * with its own rsbuild.config.ts.
 */
export async function startDev(cwd: string, config: Config, bridge: boolean): Promise<Dev> {
  const running = bridge ? await startBridge({ sclang: parseAddress(config.sclang)!, wsPort: config.wsPort }) : undefined;
  try {
    const rsbuild = await createRsbuild({ cwd, config: await loadConfig({ cwd }), loadEnv: true, callerName: "sclang-rpc-bridge" });
    rsbuild.addPlugins([bridgePage(config.wsPort)]);
    const { urls, server } = await rsbuild.startDevServer();
    return {
      bridge: running,
      urls,
      async close() {
        await server.close();
        await running?.close();
      },
    };
  } catch (error) {
    await running?.close();
    throw error;
  }
}
