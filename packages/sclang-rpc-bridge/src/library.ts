import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig, type RsbuildPlugin } from "@rsbuild/core";
import { createRslib, mergeRslibConfig } from "@rslib/core";
import { checkPlugin, localIdentName, writeDefinition } from "./definition.ts";
import { loadPageConfig } from "./page.ts";
import { SDK_VERSION, SHARED_GLOBAL, SHARED_MODULES, type PluginConfig, type PluginManifest } from "./plugin.ts";
import { PLUGIN_CONFIG } from "./settings.ts";

/** The module of the library, next to its manifest.json. */
const ENTRY = "index.js";

export interface LibraryOptions {
  /** Builds again at each change of a file of the plugin. */
  watch?: boolean;
}

export interface Library {
  /** The folder of the library. */
  outDir: string;
  /** Stops the watch of a watch build. */
  close(): Promise<void>;
}

/** Emits the manifest.json of the library of `id` at each build, a build of the watch included. */
function manifest(id: string): RsbuildPlugin {
  const text = `${JSON.stringify({ id, sdkVersion: SDK_VERSION, entry: ENTRY } satisfies PluginManifest, null, 2)}\n`;
  return {
    name: "sclang-rpc-bridge:manifest",
    setup(api) {
      api.processAssets({ stage: "additional" }, ({ compilation, sources }) => {
        compilation.emitAsset("manifest.json", new sources.RawSource(text));
      });
    },
  };
}

/**
 * Builds the library of the plugin in `root` for the app, in dist/lib: one ES module, with the CSS in it, that takes
 * the shared modules from the registry of the page, and its manifest.json. The build also takes the rules of the
 * rsbuild.config.ts of the plugin that its components need, and its .env files. Throws on a configuration that is not
 * valid, and, without `watch`, on a build that fails. With `watch`, Rsbuild logs a build that fails, and goes on
 * watching.
 */
export async function buildLibrary(root: string, { watch = false }: LibraryOptions = {}): Promise<Library> {
  const file = path.join(root, PLUGIN_CONFIG);
  if (!existsSync(file)) throw new Error(`${file} does not exist`);
  const { content } = await loadConfig<PluginConfig>({ cwd: root, path: file });
  const plugin = checkPlugin(content, root);
  const { id } = plugin.config;
  const outDir = path.join(root, "dist/lib");
  const definition = writeDefinition(root, plugin);
  const externals = Object.fromEntries(
    SHARED_MODULES.map((name) => [name, `var globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`]),
  );
  const page = (await loadPageConfig(root, "build")).content;
  const { entry: _entry, preEntry: _preEntry, ...source } = page.source ?? {};
  const { htmlPlugin: _htmlPlugin, ...tools } = page.tools ?? {};
  const fromPage = {
    lib: [],
    plugins: page.plugins,
    resolve: page.resolve,
    source,
    tools,
    output: { cssModules: page.output?.cssModules },
  };
  const rslib = await createRslib({
    cwd: root,
    loadEnv: true,
    config: mergeRslibConfig(fromPage, {
      lib: [
        {
          format: "esm",
          bundle: true,
          // With autoExtension, a plugin without "type": "module" gets index.mjs.
          autoExtension: false,
          source: { entry: { index: definition } },
          output: {
            // The default target of Rslib is node.
            target: "web",
            autoExternal: false,
            externals,
            injectStyles: true,
            cssModules: { localIdentName: localIdentName(id) },
            distPath: { root: outDir },
            // The first compile of a watch build would empty the folder, while the app can read it through a link.
            cleanDistPath: !watch,
          },
        },
      ],
      plugins: [manifest(id)],
      tools: { rspack: { module: { rules: [{ test: /\.scd$/, type: "asset/source" }] } } },
    }),
  });
  const { close } = await rslib.build({ watch });
  return { outDir, close };
}
