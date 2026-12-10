import { existsSync, readdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";

import { loadPlugin } from "../plugin-config.ts";
import { SDK_VERSION, SHARED_GLOBAL, SHARED_MODULES } from "../plugin.ts";

import { writeDefinition } from "./definition.ts";

import type { PluginManifest } from "../plugin.ts";
import type { RsbuildPlugin, Rspack } from "@rsbuild/core";

/** The folder of the library, under the root of the plugin. */
const OUT_DIR = "dist/lib";

/** The target of the library, which runs in the page of the app. */
export const LIBRARY_TARGET = "web";

/** The names of the classes of the CSS Modules of a plugin, after `prefix`. */
function localIdentifierName(prefix: string): string {
  return `${prefix}__[local]-[hash:base64:6]`;
}

/** The shared module of the UI, which a library takes whole from the page of the app. */
const UI_MODULE = "ui-components";

/** The real folder of the package `name` that the plugin in `root` resolves, if it has one. */
function packageFolder(root: string, name: string): string | undefined {
  for (let directory = root; ; directory = path.dirname(directory)) {
    const folder = path.join(directory, "node_modules", name);
    if (existsSync(folder)) {
      return realpathSync(folder);
    }
    if (path.dirname(directory) === directory) {
      return undefined;
    }
  }
}

/**
 * The externals function that fails a build on an import of a file of ui-components, such as its sheet, whose folder
 * is `uiFolder`. Why: docs/plugins.md, the shared modules.
 */
function refuseUiFiles(uiFolder: string | undefined) {
  return (
    { request, context }: Rspack.ExternalItemFunctionData,
    callback: (error?: Error | null) => void,
  ): void => {
    // css-loader turns the @import of a CSS Module into its loaders, then the path of the file from the importer.
    const target = request?.split("!").at(-1) ?? "";
    const file =
      context !== undefined && /^\.{1,2}\/|^\//u.test(target)
        ? path.resolve(context, target)
        : undefined;
    const real =
      file !== undefined && existsSync(file) ? realpathSync(file) : file;
    if (
      target.startsWith(`${UI_MODULE}/`) ||
      (uiFolder !== undefined && real?.startsWith(uiFolder + path.sep) === true)
    ) {
      callback(
        new Error(
          `${target}: the page of the app holds the one copy of ${UI_MODULE} and of its sheet, so a library imports only ${UI_MODULE}. The page alone imports the sheet in its entry, such as src/index.tsx.`,
        ),
      );
      return;
    }
    callback();
  };
}

/** The module of the library, next to its manifest.json. */
const ENTRY = "index.js";

/** The files of the library that the app reads. */
const KEEP = [/[\\/]index\.js$/u, /[\\/]manifest\.json$/u];

/** A pattern of the files under `folder`. */
function under(folder: string): RegExp {
  return new RegExp(
    `^${(folder + path.sep).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`,
    "u",
  );
}

/** Removes from the folder `copy` each file and folder that the folder `source` lacks. */
function prune(copy: string, source: string) {
  if (!existsSync(copy)) {
    return;
  }
  for (const entry of readdirSync(copy, { withFileTypes: true })) {
    const there = path.join(source, entry.name);
    if (!existsSync(there)) {
      rmSync(path.join(copy, entry.name), { recursive: true, force: true });
    } else if (entry.isDirectory()) {
      prune(path.join(copy, entry.name), there);
    }
  }
}

/**
 * The Rsbuild plugin of the library of a plugin for the app, under Rslib. It reads the plugin.config.ts of the root,
 * and builds one ES module in dist/lib, with the CSS in it, that takes the shared modules from the registry of the page
 * of the app. Next to it, it emits manifest.json and a copy of each folder of includePaths. Throws on a configuration
 * that is not valid, and on a library whose target is not web.
 */
export function pluginLibrary(): RsbuildPlugin {
  return {
    name: "sclang-rpc-cli:lib",
    async setup(api) {
      const root = api.context.rootPath;
      const plugin = await loadPlugin(root);
      const { id } = plugin.config;
      const entry = writeDefinition(root, plugin);
      const externals = Object.fromEntries(
        SHARED_MODULES.map((name) => [
          name,
          `var globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`,
        ]),
      );
      const { includePaths } = plugin;
      const manifest = `${JSON.stringify({ id, sdkVersion: SDK_VERSION, entry: ENTRY, includePaths } satisfies PluginManifest, null, 2)}\n`;

      api.modifyEnvironmentConfig((config, { mergeEnvironmentConfig }) => {
        if (config.output.target !== LIBRARY_TARGET) {
          throw new Error(
            `rslib.config.ts sets output.target to ${JSON.stringify(config.output.target)}: the library runs in the page of the app, so remove the target, or set it to ${JSON.stringify(LIBRARY_TARGET)}`,
          );
        }
        const merged = mergeEnvironmentConfig(config, {
          output: {
            autoExternal: false,
            injectStyles: true,
            cssModules: { localIdentName: localIdentifierName(id) },
            distPath: { root: OUT_DIR },
            filename: { js: "[name].js" },
            cleanDistPath: {
              enable: true,
              keep: [
                ...KEEP,
                ...includePaths.map((folder) =>
                  under(path.join(root, OUT_DIR, folder)),
                ),
              ],
            },
            copy: includePaths.map((folder) => ({
              from: path.join(root, folder),
              to: folder,
            })),
          },
        });
        merged.source.entry = { index: entry };
        merged.output.externals = [
          externals,
          refuseUiFiles(packageFolder(root, UI_MODULE)),
        ];
        return merged;
      });
      // The copy adds and replaces files, and removes none, also under --watch.
      api.onAfterBuild(() => {
        for (const folder of includePaths) {
          prune(path.join(root, OUT_DIR, folder), path.join(root, folder));
        }
      });
      api.processAssets({ stage: "additional" }, ({ compilation, sources }) => {
        compilation.emitAsset("manifest.json", new sources.RawSource(manifest));
      });
    },
  };
}
