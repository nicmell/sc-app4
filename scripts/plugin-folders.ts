// The plugins of the repository, and their links in the plugins folder of an app directory.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import path from "node:path";

/** The names of the folders of `repository`/plugins that hold a plugin.config.ts, in order. */
export function pluginFolders(repository: string): string[] {
  const folder = path.join(repository, "plugins");
  return readdirSync(folder, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        existsSync(path.join(folder, entry.name, "plugin.config.ts")),
    )
    .map((entry) => entry.name)
    .toSorted();
}

/** The dist/lib of the plugin `name` of `repository`, where `sclang-rpc-cli lib` writes its library. */
function libraryOf(repository: string, name: string): string {
  return path.join(repository, "plugins", name, "dist", "lib");
}

/** Points `link` at `library`. It replaces an old link, or the folder of the old --app-dir, and refuses the rest. */
function linkLibrary(link: string, library: string): void {
  const stat = lstatSync(link, { throwIfNoEntry: false });
  if (stat === undefined) {
    symlinkSync(library, link);
    return;
  }
  if (stat.isSymbolicLink()) {
    if (readlinkSync(link) === library) {
      return;
    }
    rmSync(link);
  } else if (
    stat.isDirectory() &&
    readdirSync(link).every((name) =>
      ["index.js", "manifest.json"].includes(name),
    )
  ) {
    rmSync(link, { recursive: true });
  } else {
    throw new Error(
      `${link} is not a link to ${library}: move it away, then start again`,
    );
  }
  symlinkSync(library, link);
}

/**
 * Points `appFolder`/plugins/<name> at the library of each plugin of `repository`. It removes the link of a plugin
 * that left `repository`/plugins, and leaves the other entries of the folder.
 */
export function linkPlugins(appFolder: string, repository: string): void {
  const plugins = pluginFolders(repository);
  const folder = path.join(appFolder, "plugins");
  mkdirSync(folder, { recursive: true });
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const link = path.join(folder, entry.name);
    if (
      entry.isSymbolicLink() &&
      !plugins.includes(entry.name) &&
      readlinkSync(link) === libraryOf(repository, entry.name)
    ) {
      rmSync(link);
    }
  }
  for (const name of plugins) {
    linkLibrary(path.join(folder, name), libraryOf(repository, name));
  }
}
