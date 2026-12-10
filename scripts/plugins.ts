// Runs yarn with the arguments of this script in each plugin of plugins/, in the order of their names, and stops at the
// first that fails: node scripts/plugins.ts install. With run <script>, it skips a plugin without that script.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { pluginFolders } from "./plugin-folders.ts";

/** Whether the package.json of `folder` has the script `name`. */
function hasScript(folder: string, name: string): boolean {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(folder, "package.json"), "utf8"),
  );
  const scripts =
    typeof manifest === "object" && manifest !== null && "scripts" in manifest
      ? manifest.scripts
      : undefined;
  return typeof scripts === "object" && scripts !== null && name in scripts;
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("usage: node scripts/plugins.ts <arguments of yarn>");
  process.exit(2);
}
const script = args[0] === "run" ? args[1] : undefined;
for (const name of pluginFolders(path.resolve("."))) {
  const folder = path.join("plugins", name);
  if (script !== undefined && !hasScript(folder, script)) {
    console.log(`${folder} has no script ${script}: skipped`);
    continue;
  }
  const run = spawnSync("yarn", ["--cwd", folder, ...args], {
    stdio: "inherit",
  });
  if (run.status !== 0) {
    process.exit(run.status ?? 1);
  }
}
