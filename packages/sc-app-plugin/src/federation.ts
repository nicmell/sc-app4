import { createModuleFederationConfig, pluginModuleFederation } from "@module-federation/rsbuild-plugin";
import type { RsbuildPlugin, RsbuildPlugins } from "@rsbuild/core";

/** The dependencies that the app and its plugins share: one copy loads when their versions match. */
export const SHARED = {
  react: { requiredVersion: "^19.0.0" },
  "react-dom": { requiredVersion: "^19.0.0" },
  "react-dom/client": { requiredVersion: "^19.0.0" },
  "sclang-rpc": { requiredVersion: "^0.1.0" },
};

/** Settings that every plugin needs, because the app loads its chunks from another origin. */
const remoteSettings: RsbuildPlugin = {
  name: "sc-app-plugin:remote",
  setup(api) {
    api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) =>
      mergeRsbuildConfig(config, {
        // With lazy compilation, the dynamic imports of a parcel never resolve in a page of another origin.
        dev: { lazyCompilation: false, assetPrefix: "auto" },
        // The chunks load next to the manifest: from the dev server, or from the files of the app.
        output: { assetPrefix: "auto" },
      }),
    );
  },
};

/** The Rsbuild plugins of a plugin named `name`: Module Federation, which exposes `./plugin` from `src/plugin.ts`. */
export function pluginScAppRemote(name: string): RsbuildPlugins {
  const federation = createModuleFederationConfig({ name, exposes: { "./plugin": "./src/plugin.ts" }, shared: SHARED, dts: false });
  return [pluginModuleFederation(federation), remoteSettings];
}

/** The Rsbuild plugins of the app named `name`: Module Federation without remotes, since they come from the catalog. */
export function pluginScAppHost(name: string): RsbuildPlugins {
  return [pluginModuleFederation(createModuleFederationConfig({ name, remotes: {}, shared: SHARED, dts: false }))];
}
