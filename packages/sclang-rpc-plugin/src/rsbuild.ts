import { createModuleFederationConfig, pluginModuleFederation } from "@module-federation/rsbuild-plugin";
import type { RsbuildPlugin, RsbuildPlugins } from "@rsbuild/core";
import { resolveSettings, SETTINGS, type Settings } from "sclang-rpc-bridge/settings";

/** The dependencies that the app and its plugins share: one copy loads when their versions match. */
export const SHARED = {
  react: { requiredVersion: "^19.0.0" },
  "react-dom": { requiredVersion: "^19.0.0" },
  "react-dom/client": { requiredVersion: "^19.0.0" },
  "sclang-rpc": { requiredVersion: "^0.1.0" },
};

/** The options of `pluginSclangRpc`: the name of the plugin, and the settings of its bridge in development. */
export interface PluginOptions extends Partial<Settings> {
  /** The Module Federation name of the plugin, which the catalog of the app gives as `remote`. */
  name: string;
}

/** Puts `name` in the classes of the CSS Modules, unless the configuration names them itself. */
function cssNames(name: string): RsbuildPlugin {
  return {
    name: "sclang-rpc-plugin:css-names",
    setup(api) {
      // css-loader hashes only the path of the file and the name of the class: without `name`, two plugins built
      // apart give `.root` of src/App.module.css the same class.
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) =>
        config.output?.cssModules?.localIdentName
          ? config
          : mergeRsbuildConfig(config, { output: { cssModules: { localIdentName: `${name}__[local]-[hash:base64:6]` } } }),
      );
    },
  };
}

/** What a plugin needs besides Module Federation: its settings for the CLI and for its page, and `.scd` files as text. */
function remote(settings: Settings): RsbuildPlugin {
  const script = `window.__SCLANG_RPC__ = ${JSON.stringify({ url: `ws://127.0.0.1:${settings.wsPort}` })};`;
  return {
    name: "sclang-rpc-plugin:remote",
    setup(api) {
      api.expose(SETTINGS, settings);
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) =>
        mergeRsbuildConfig(config, {
          // With lazy compilation, the dynamic imports of a parcel never resolve in a page of another origin.
          dev: { lazyCompilation: false, assetPrefix: "auto" },
          // The chunks load next to the manifest: from the dev server, or from the files of the app.
          output: { assetPrefix: "auto" },
        }),
      );
      api.modifyRspackConfig((config) => {
        config.module ??= {};
        config.module.rules ??= [];
        config.module.rules.push({ test: /\.scd$/, type: "asset/source" });
      });
      api.modifyHTMLTags(({ headTags, bodyTags }) => ({ headTags: [{ tag: "script", children: script }, ...headTags], bodyTags }));
    },
  };
}

/**
 * The Rsbuild plugins of a plugin: Module Federation, which exposes `./plugin` from `src/plugin.config.ts`, the
 * settings of its bridge, and the names of its CSS classes. Throws on settings that are not valid.
 */
export function pluginSclangRpc({ name, ...settings }: PluginOptions): RsbuildPlugins {
  const federation = createModuleFederationConfig({
    name,
    exposes: { "./plugin": "./src/plugin.config.ts" },
    shared: SHARED,
    dts: false,
  });
  return [pluginModuleFederation(federation), cssNames(name), remote(resolveSettings(settings))];
}

/** The Rsbuild plugins of the app: Module Federation without remotes, since they come from the catalog. */
export function pluginSclangRpcHost({ name }: { name: string }): RsbuildPlugins {
  return [pluginModuleFederation(createModuleFederationConfig({ name, remotes: {}, shared: SHARED, dts: false })), cssNames(name)];
}
