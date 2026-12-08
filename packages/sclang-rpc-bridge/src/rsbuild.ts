import type { RsbuildPlugin, RsbuildPlugins } from "@rsbuild/core";
import { checkPlugin, localIdentName, type Plugin } from "./rstack/config.ts";
import type { PluginConfig } from "./plugin.ts";

/** Puts `prefix` in the classes of the CSS Modules, unless the configuration names them itself. */
function cssNames(prefix: string): RsbuildPlugin {
  return {
    name: "sclang-rpc-bridge:css-names",
    setup(api) {
      // css-loader hashes only the path of the file and the name of the class: without `prefix`, two plugins built
      // apart give `.root` of src/App.module.css the same class.
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) =>
        config.output?.cssModules?.localIdentName
          ? config
          : mergeRsbuildConfig(config, { output: { cssModules: { localIdentName: localIdentName(prefix) } } }),
      );
    },
  };
}

/**
 * The page of the plugin alone: SCLANG_RPC_URL, the URL of its bridge, a restart for plugin.config.ts, and its build in
 * dist/frontend, unless the configuration names a folder. In a build of Rslib, such as that of the library, it does
 * nothing.
 */
function page(plugin: Plugin): RsbuildPlugin {
  return {
    name: "sclang-rpc-bridge:page",
    setup(api) {
      if (api.context.callerName === "rslib") return;
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) => {
        // The config here holds the defaults already, such as the root dist.
        const distPath = api.getRsbuildConfig("original").output?.distPath;
        const named = typeof distPath === "string" || distPath?.root !== undefined;
        const merged = mergeRsbuildConfig(config, {
          source: { define: { SCLANG_RPC_URL: JSON.stringify(`ws://127.0.0.1:${plugin.settings.wsPort}`) } },
          // dist/lib holds the library that sclang-rpc-bridge lib writes.
          output: named ? {} : { distPath: { root: "dist/frontend" } },
        });
        merged.dev ??= {};
        merged.dev.watchFiles = [...[config.dev?.watchFiles ?? []].flat(), { paths: plugin.file, type: "reload-server" }];
        return merged;
      });
    },
  };
}

/**
 * The Rsbuild plugins of the page of a plugin alone, from `config`, the default export of its plugin.config.ts. `root`
 * is the folder of the plugin, the folder of the build by default. Throws on a configuration that is not valid.
 */
export function pluginSclangRpc(config: PluginConfig, { root = process.cwd() }: { root?: string } = {}): RsbuildPlugins {
  const plugin = checkPlugin(config, root);
  return [cssNames(plugin.config.id), page(plugin)];
}
