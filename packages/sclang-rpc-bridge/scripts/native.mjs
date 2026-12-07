// Builds the Node addon of crates/bridge-node with cargo, at the root of the workspace, and puts it in
// native/sclang-bridge.node. With --release, it builds the profile release-node.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const release = process.argv.includes("--release");
const profile = release ? "release-node" : "dev";
const built = spawnSync("cargo", ["build", "-p", "sclang-bridge-node", "--profile", profile], { cwd: root, stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);

const library = path.join(root, "target", release ? "release-node" : "debug", "libsclang_bridge_node.dylib");
const addon = path.join(import.meta.dirname, "../native/sclang-bridge.node");
mkdirSync(path.dirname(addon), { recursive: true });
// A process that loaded the addon keeps the file that it opened: the rename gives the path a new file.
copyFileSync(library, `${addon}.tmp`);
renameSync(`${addon}.tmp`, addon);
