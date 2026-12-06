import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { loadConfig, type RsbuildPlugin } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { createRslib } from "@rslib/core";
import { checkPlugin, localIdentName, writeDefinition } from "./definition.ts";
import { SDK_VERSION, SHARED_GLOBAL, SHARED_MODULES, type PluginConfig, type PluginManifest } from "./plugin.ts";
import { PLUGIN_CONFIG } from "./settings.ts";

/** The module of the library, next to its manifest.json. */
const ENTRY = "index.js";

export interface LibraryOptions {
  /** The app directory: the library goes to its plugins/<id>, instead of dist/app. */
  appDir?: string;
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
 * Builds the library of the plugin in `root` for the app: one ES module, with the CSS in it, that takes the shared
 * modules from the registry of the page, and its manifest.json. Throws on a configuration that is not valid, on an
 * app directory whose plugins/<id> holds the plugin itself, and, without `watch`, on a build that fails. With `watch`,
 * Rsbuild logs a build that fails, and goes on watching.
 */
export async function buildLibrary(root: string, { appDir, watch = false }: LibraryOptions = {}): Promise<Library> {
  const file = path.join(root, PLUGIN_CONFIG);
  if (!existsSync(file)) throw new Error(`${file} does not exist`);
  const { content } = await loadConfig<PluginConfig>({ cwd: root, path: file });
  const plugin = checkPlugin(content, root);
  const { id } = plugin.config;
  const outDir = appDir === undefined ? path.join(root, "dist/app") : path.resolve(appDir, "plugins", id);
  const toRoot = path.relative(existsSync(outDir) ? realpathSync(outDir) : outDir, realpathSync(root));
  if (!toRoot.startsWith("..") && !path.isAbsolute(toRoot)) {
    throw new Error(`${outDir} holds the plugin itself: the library needs another app directory`);
  }
  const definition = writeDefinition(root, plugin);
  const externals = Object.fromEntries(
    SHARED_MODULES.map((name) => [name, `var globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`]),
  );
  const rslib = await createRslib({
    cwd: root,
    config: {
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
            // With true, Rsbuild empties any folder but /, so only dist/app, inside the plugin, gets emptied.
            cleanDistPath: appDir === undefined,
          },
        },
      ],
      plugins: [pluginReact(), manifest(id)],
      tools: { rspack: { module: { rules: [{ test: /\.scd$/, type: "asset/source" }] } } },
    },
  });
  const { close } = await rslib.build({ watch });
  return { outDir, close };
}
