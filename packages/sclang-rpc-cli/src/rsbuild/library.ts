import {
  existsSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";

import { pluginModuleFederation } from "@module-federation/rsbuild-plugin";

import { SDK_VERSION, SHARED_MODULES } from "../plugin.ts";

import type { Plugin } from "../plugin-config.ts";
import type { PluginMetaData } from "../plugin.ts";
import type { WidgetModule } from "../widgets.ts";
import type { RsbuildPlugin, Rspack } from "@rsbuild/core";
import type { LibConfig } from "@rslib/core";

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

/**
 * The device and the inode of `file`, if it exists. On macOS, two names that differ only in the case of a letter are
 * one file, and the folder lists the name that the file had first.
 */
function identity(file: string): string | undefined {
  const stats = statSync(file, { bigint: true, throwIfNoEntry: false });
  return stats === undefined ? undefined : `${stats.dev}:${stats.ino}`;
}

/** Removes from `folder` each file whose identity `kept` lacks, then each folder that is left empty. */
function removeOthers(folder: string, kept: ReadonlySet<string>): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      removeOthers(file, kept);
      if (readdirSync(file).length === 0) {
        rmSync(file, { recursive: true, force: true });
      }
    } else if (!kept.has(identity(file) ?? "")) {
      rmSync(file, { force: true });
    }
  }
}

/** The name of the container of the remote of the plugin `id`, a global of the page, which also keys its chunks. */
function containerName(id: string): string {
  return `__sc_app_plugin_${id}`;
}

/**
 * The library of `plugin` for Rslib: a remote of Module Federation, with the expose `./<id>` for each widget of
 * `modules`. It takes the shared modules from the page of the app, and its mf-manifest.json holds the data of the app
 * at `metaData.scApp`. Why its names, its minifier and its shared modules: docs/plugins.md, the library and the shared
 * modules.
 */
export function remoteLibrary(
  plugin: Plugin,
  modules: WidgetModule[],
): LibConfig {
  const scApp: PluginMetaData = {
    sdkVersion: SDK_VERSION,
    includePaths: plugin.includePaths,
    widgets: Object.fromEntries(
      modules.map(({ id, title, fields, defaultProps }) => [
        id,
        { title, fields, defaultProps },
      ]),
    ),
  };
  const container = containerName(plugin.id);
  return {
    format: "mf",
    output: { minify: true },
    tools: {
      rspack: (config, { mergeConfig }) =>
        mergeConfig(config, { output: { uniqueName: container } }),
    },
    plugins: [
      pluginModuleFederation({
        name: plugin.id,
        library: { type: "global", name: container },
        exposes: Object.fromEntries(
          modules.map(({ id, module }) => [`./${id}`, module]),
        ),
        shared: Object.fromEntries(
          SHARED_MODULES.map((name) => [
            name,
            { singleton: true, import: false, requiredVersion: false },
          ]),
        ),
        dts: false,
        manifest: {
          additionalData: ({ stats }) => {
            Object.assign(stats.metaData, { scApp });
            return stats;
          },
        },
      }),
    ],
  };
}

/**
 * The Rsbuild plugin of the library of `plugin` for the app, under Rslib, next to `remoteLibrary`. It builds in
 * dist/lib, with the classes of the CSS Modules after the id of the plugin, the files at URLs relative to the manifest,
 * and a copy of each folder of includePaths. After a build that succeeds, it removes from dist/lib each file that the
 * build did not emit. Throws on a library whose target is not web.
 */
export function pluginLibrary({ id, includePaths }: Plugin): RsbuildPlugin {
  return {
    name: "sclang-rpc-cli:lib",
    setup(api) {
      const root = api.context.rootPath;
      api.modifyEnvironmentConfig((config, { mergeEnvironmentConfig }) => {
        if (config.output.target !== LIBRARY_TARGET) {
          throw new Error(
            `rslib.config.ts sets output.target to ${JSON.stringify(config.output.target)}: the library runs in the page of the app, so remove the target, or set it to ${JSON.stringify(LIBRARY_TARGET)}`,
          );
        }
        const merged = mergeEnvironmentConfig(config, {
          output: {
            assetPrefix: "auto",
            cssModules: { localIdentName: localIdentifierName(id) },
            distPath: { root: OUT_DIR },
            cleanDistPath: false,
            copy: includePaths.map((folder) => ({
              from: path.join(root, folder),
              to: folder,
            })),
            externals: [refuseUiFiles(packageFolder(root, UI_MODULE))],
          },
        });
        // Why no entry: docs/plugins.md, the library.
        merged.source.entry = {};
        return merged;
      });
      api.onAfterEnvironmentCompile(({ stats }) => {
        if (stats === undefined || stats.hasErrors()) {
          return;
        }
        const out = path.join(root, OUT_DIR);
        const kept = stats.compilation
          .getAssets()
          .map(({ name }) => identity(path.join(out, name)))
          .filter((asset) => asset !== undefined);
        removeOthers(out, new Set(kept));
      });
    },
  };
}
