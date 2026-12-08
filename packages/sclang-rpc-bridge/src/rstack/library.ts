import type { RsbuildPlugin } from "@rsbuild/core";
import { SDK_VERSION, SHARED_GLOBAL, SHARED_MODULES, type PluginManifest } from "../plugin.ts";
import { loadPlugin, localIdentName } from "./config.ts";
import { writeDefinition } from "./definition.ts";

/** The folder of the library, under the root of the plugin. */
const OUT_DIR = "dist/lib";

/** The module of the library, next to its manifest.json. */
const ENTRY = "index.js";

/** The files of the library that the app reads. A build removes the other files of its folder, and writes over these. */
const KEEP = [/[\\/]index\.js$/, /[\\/]manifest\.json$/];

/**
 * The Rsbuild plugin of the library of a plugin for the app, for define.lib(). It reads the plugin.config.ts of the
 * root, and builds one ES module in dist/lib, with the CSS in it, that takes the shared modules from the registry of
 * the page of the app. Next to it, it emits manifest.json. Throws on a configuration that is not valid, and on a
 * library whose target is not web.
 */
export function pluginLibrary(): RsbuildPlugin {
  return {
    name: "sclang-rpc-bridge:lib",
    async setup(api) {
      if (api.context.callerName !== "rslib") throw new Error("pluginLibrary builds the library: it goes in define.lib(), not in define.app()");
      const root = api.context.rootPath;
      const plugin = await loadPlugin(root);
      const { id } = plugin.config;
      const entry = writeDefinition(root, plugin);
      const externals = Object.fromEntries(
        SHARED_MODULES.map((name) => [name, `var globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`]),
      );
      const manifest = `${JSON.stringify({ id, sdkVersion: SDK_VERSION, entry: ENTRY } satisfies PluginManifest, null, 2)}\n`;

      api.modifyEnvironmentConfig((config, { mergeEnvironmentConfig }) => {
        if (config.output.target !== "web") {
          throw new Error(`pluginLibrary: the library runs in the page of the app, so define.lib() needs output: { target: "web" }, not ${JSON.stringify(config.output.target)}`);
        }
        const merged = mergeEnvironmentConfig(config, {
          output: {
            injectStyles: true,
            cssModules: { localIdentName: localIdentName(id) },
            distPath: { root: OUT_DIR },
            filename: { js: "[name].js" },
            cleanDistPath: { enable: true, keep: KEEP },
          },
        });
        merged.source.entry = { index: entry };
        // Replaced, not merged: the externals of the autoExternal of Rslib stay imports, which the page of the app does not resolve.
        merged.output.externals = externals;
        return merged;
      });
      api.modifyBundlerChain((chain) => {
        chain.module.rule("sclang-rpc-bridge-main").test(/\.scd$/).type("asset/source");
      });
      api.processAssets({ stage: "additional" }, ({ compilation, sources }) => {
        compilation.emitAsset("manifest.json", new sources.RawSource(manifest));
      });
    },
  };
}
