import {
  existsSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";

import { loadPlugin, PLUGIN_CONFIG } from "../plugin-config.ts";
import { SDK_VERSION, SHARED_GLOBAL, SHARED_MODULES } from "../plugin.ts";
import { widgetModules } from "../widgets.ts";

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

/** The name of the entry of the widget at `index` in plugin.config.ts, which names its file in dist/lib. */
function entryName(index: number): string {
  return `widget-${index}`;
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

/**
 * The Rsbuild plugin of the library of a plugin for the app, under Rslib. It builds the module of each widget of the
 * plugin.config.ts of the root into an ES module of its own in dist/lib, with its CSS in it, and with the code that
 * widgets share in chunks. The modules take the shared modules from the registry of the page of the app. Next to them,
 * it emits manifest.json, which names the module of each widget, and a copy of each folder of includePaths. Throws on
 * a configuration that is not valid, and on a library whose target is not web.
 */
export function pluginLibrary(): RsbuildPlugin {
  return {
    name: "sclang-rpc-cli:lib",
    async setup(api) {
      const root = api.context.rootPath;
      const { id, includePaths, widgets } = await loadPlugin(root);
      const file = path.join(root, PLUGIN_CONFIG);
      const modules = await widgetModules(file, widgets);
      if (modules.length === 0) {
        throw new Error(
          `${file}: widgets holds no widget, and a library needs one`,
        );
      }
      const externals = Object.fromEntries(
        SHARED_MODULES.map((name) => [
          name,
          `var globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`,
        ]),
      );
      const manifest = {
        id,
        sdkVersion: SDK_VERSION,
        includePaths,
        widgets: Object.fromEntries(
          modules.map(({ id: widget, slot, title }, index) => [
            widget,
            { slot, title, entry: `${entryName(index)}.js` },
          ]),
        ),
      } satisfies PluginManifest;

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
            cleanDistPath: false,
            copy: includePaths.map((folder) => ({
              from: path.join(root, folder),
              to: folder,
            })),
          },
          tools: { rspack: { optimization: { runtimeChunk: "single" } } },
        });
        merged.source.entry = Object.fromEntries(
          modules.map(({ module }, index) => [entryName(index), module]),
        );
        merged.output.externals = [
          externals,
          refuseUiFiles(packageFolder(root, UI_MODULE)),
        ];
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
      api.processAssets({ stage: "additional" }, ({ compilation, sources }) => {
        compilation.emitAsset(
          "manifest.json",
          new sources.RawSource(`${JSON.stringify(manifest, null, 2)}\n`),
        );
      });
    },
  };
}
