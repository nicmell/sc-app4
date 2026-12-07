import { spawnSync } from "node:child_process";
import path from "node:path";
import { ADDON, copyAddon } from "../src/native.ts";

const root = path.resolve(import.meta.dirname, "../../..");
const profile = process.argv.includes("--release") ? "release-node" : "dev";
const args = ["build", "-p", "sclang-bridge-node", "--profile", profile, "--message-format=json-render-diagnostics"];
const built = spawnSync("cargo", args, { cwd: root, stdio: ["inherit", "pipe", "inherit"], encoding: "utf8", maxBuffer: 64 << 20 });
if (built.error) {
  console.error(`cannot run cargo: ${built.error.message}`);
  process.exit(1);
}
if (built.status !== 0) process.exit(built.status ?? 1);

// The messages of cargo name the dylib, wherever CARGO_TARGET_DIR or the configuration puts the target folder.
const library = built.stdout
  .split("\n")
  .filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line))
  .filter((message) => message.reason === "compiler-artifact" && message.target.name === "sclang_bridge_node")
  .flatMap((message) => message.filenames)
  .find((file) => file.endsWith(".dylib"));
if (!library) {
  console.error("cargo built no dylib of sclang-bridge-node");
  process.exit(1);
}
copyAddon(library, ADDON);
