import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildLibrary } from "../src/library.ts";
import { SDK_VERSION, SHARED_GLOBAL } from "../src/plugin.ts";

/** The folder of a plugin with a component, its CSS Module, and main.scd: `root`, or a new temporary folder. */
function pluginRoot(root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-library-"))) {
  mkdirSync(path.join(root, "src"), { recursive: true });
  // No "type": "module": with it missing, the autoExtension of Rslib would name the library index.mjs.
  writeFileSync(path.join(root, "package.json"), `{ "name": "a", "private": true }\n`);
  writeFileSync(
    path.join(root, "plugin.config.ts"),
    `export default {
  id: "a",
  main: "main.scd",
  contributions: [{ id: "a.slider", slot: "panel", title: "A", component: "./src/Slider.tsx" }],
};
`,
  );
  writeFileSync(
    path.join(root, "src/Slider.tsx"),
    `import { useState } from "react";
import styles from "./Slider.module.css";

export default function Slider() {
  const [value] = useState(1);
  return <div className={styles.root}>{value}</div>;
}
`,
  );
  writeFileSync(path.join(root, "src/Slider.module.css"), ".root { color: red; }\n");
  writeFileSync(path.join(root, "main.scd"), "~freq = 440;\n");
  return root;
}

test("the library is one module with the CSS in it, which takes the shared modules from the registry", async () => {
  const root = pluginRoot();
  const { outDir } = await buildLibrary(root);
  assert.equal(outDir, path.join(root, "dist/app"));
  assert.deepEqual(readdirSync(outDir).sort(), ["index.js", "manifest.json"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(outDir, "manifest.json"), "utf8")), { id: "a", sdkVersion: SDK_VERSION, entry: "index.js" });
  const library = readFileSync(path.join(outDir, "index.js"), "utf8");
  for (const name of ["react", "react/jsx-runtime"]) {
    assert.ok(library.includes(`globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`), name);
  }
  assert.doesNotMatch(library, /^import\s/m);
  assert.match(library, /a__root-/);
  assert.ok(library.includes("~freq = 440;"));
});

test("with an app directory, the library goes to its plugins folder", async () => {
  const root = pluginRoot();
  const appDir = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-app-"));
  const { outDir } = await buildLibrary(root, { appDir });
  assert.equal(outDir, path.join(appDir, "plugins/a"));
  assert.ok(existsSync(path.join(outDir, "index.js")) && existsSync(path.join(outDir, "manifest.json")));
  assert.ok(!existsSync(path.join(root, "dist/app")));
});

test("with an app directory, the build writes over the library, and keeps the other files of the folder", async () => {
  const appDir = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-app-"));
  mkdirSync(path.join(appDir, "plugins/a"), { recursive: true });
  writeFileSync(path.join(appDir, "plugins/a/notes.txt"), "kept\n");
  writeFileSync(path.join(appDir, "plugins/a/index.js"), "old\n");
  await buildLibrary(pluginRoot(), { appDir });
  assert.equal(readFileSync(path.join(appDir, "plugins/a/notes.txt"), "utf8"), "kept\n");
  assert.notEqual(readFileSync(path.join(appDir, "plugins/a/index.js"), "utf8"), "old\n");
});

test("an app directory whose plugins/<id> holds the plugin gives an error, and the plugin keeps its files", async () => {
  const appDir = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-app-"));
  const root = pluginRoot(path.join(appDir, "plugins/a"));
  await assert.rejects(buildLibrary(root, { appDir }), /holds the plugin itself: the library needs another app directory/);
  await assert.rejects(buildLibrary(root, { appDir: path.join(appDir, "..", path.basename(appDir)) }), /holds the plugin itself/);
  assert.deepEqual(readdirSync(root).sort(), ["main.scd", "package.json", "plugin.config.ts", "src"]);
});

test("a plugin without plugin.config.ts gives an error with its path", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-library-"));
  await assert.rejects(buildLibrary(root), new RegExp(`${path.join(root, "plugin.config.ts")} does not exist`));
});
