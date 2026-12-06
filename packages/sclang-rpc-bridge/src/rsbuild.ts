import { createModuleFederationConfig, pluginModuleFederation } from "@module-federation/rsbuild-plugin";
import type { RsbuildPlugin, RsbuildPlugins } from "@rsbuild/core";
import { checkPlugin, localIdentName, writeDefinition, type Plugin } from "./definition.ts";
import { SDK_VERSION, type ManifestData, type PluginConfig } from "./plugin.ts";

/** The dependencies that the app and its plugins share: one copy loads when their versions match. */
export const SHARED = {
  react: { requiredVersion: "^19.0.0" },
  "react-dom": { requiredVersion: "^19.0.0" },
  "react-dom/client": { requiredVersion: "^19.0.0" },
  "sclang-rpc": { requiredVersion: "^0.1.0" },
  // The context of SclangRpcProvider: useSclang in a plugin finds the provider of the app only in the same copy.
  "sclang-rpc/react": { requiredVersion: "^0.1.0" },
};

/** Puts `name` in the classes of the CSS Modules, unless the configuration names them itself. */
function cssNames(name: string): RsbuildPlugin {
  return {
    name: "sclang-rpc-bridge:css-names",
    setup(api) {
      // css-loader hashes only the path of the file and the name of the class: without `name`, two plugins built
      // apart give `.root` of src/App.module.css the same class.
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) =>
        config.output?.cssModules?.localIdentName
          ? config
          : mergeRsbuildConfig(config, { output: { cssModules: { localIdentName: localIdentName(name) } } }),
      );
    },
  };
}

/**
 * What a plugin needs besides Module Federation: its chunks next to the manifest, a restart for plugin.config.ts, the
 * `.scd` files as text, and SCLANG_RPC_URL, the URL of the bridge of its page alone.
 */
function remote(plugin: Plugin): RsbuildPlugin {
  return {
    name: "sclang-rpc-bridge:remote",
    setup(api) {
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) => {
        const merged = mergeRsbuildConfig(config, {
          // With lazy compilation, the dynamic imports of a component never resolve in a page of another origin.
          dev: { lazyCompilation: false, assetPrefix: "auto" },
          // The chunks load next to the manifest: from the dev server, or from the files of the app.
          output: { assetPrefix: "auto" },
          source: { define: { SCLANG_RPC_URL: JSON.stringify(`ws://127.0.0.1:${plugin.settings.wsPort}`) } },
        });
        merged.dev!.watchFiles = [...[config.dev?.watchFiles ?? []].flat(), { paths: plugin.file, type: "reload-server" }];
        return merged;
      });
      api.modifyRspackConfig((config) => {
        config.module ??= {};
        config.module.rules ??= [];
        config.module.rules.push({ test: /\.scd$/, type: "asset/source" });
      });
    },
  };
}

/**
 * The Rsbuild plugins of a plugin, from `config`, the default export of its plugin.config.ts. `root` is the folder of
 * the plugin, the folder of the build by default. Module Federation exposes ./plugin from the module that the build
 * generates, `cssNames` names the classes, and `remote` adds the rest. Throws on a configuration that is not valid.
 */
export function pluginSclangRpc(config: PluginConfig, { root = process.cwd() }: { root?: string } = {}): RsbuildPlugins {
  const plugin = checkPlugin(config, root);
  const definition = writeDefinition(root, plugin);
  const federation = createModuleFederationConfig({
    name: plugin.config.name,
    exposes: { "./plugin": definition },
    shared: SHARED,
    dts: false,
    manifest: {
      additionalData: ({ stats }) => {
        (stats.metaData as unknown as { sclangRpc: ManifestData }).sclangRpc = { sdkVersion: SDK_VERSION };
        return stats;
      },
    },
    experiments: { asyncStartup: true },
  });
  return [pluginModuleFederation(federation), cssNames(plugin.config.name), remote(plugin)];
}

/** The Rsbuild plugins of the app: Module Federation without remotes, since they come from the catalog. */
export function pluginSclangRpcHost({ name }: { name: string }): RsbuildPlugins {
  const federation = createModuleFederationConfig({ name, remotes: {}, shared: SHARED, dts: false, experiments: { asyncStartup: true } });
  return [pluginModuleFederation(federation), cssNames(name)];
}
