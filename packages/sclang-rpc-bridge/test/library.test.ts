import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildLibrary } from "../src/library.ts";
import { SDK_VERSION, SHARED_GLOBAL } from "../src/plugin.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The rsbuild.config.mjs of a plugin, as in plugins/example, with `more` in its object. */
function rsbuildConfig(more = "") {
  return `import { pluginReact } from ${JSON.stringify(import.meta.resolve("@rsbuild/plugin-react"))};
import { pluginSclangRpc } from ${JSON.stringify(import.meta.resolve("../src/rsbuild.ts"))};
import plugin from "./plugin.config.ts";

export default {
  plugins: [pluginReact(), pluginSclangRpc(plugin, { root: import.meta.dirname })],
  ${more}
};
`;
}

/** The folder of a plugin with its rsbuild.config.mjs, a component, its CSS Module, and main.scd. */
function pluginRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-library-"));
  mkdirSync(path.join(root, "src"));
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
  writeFileSync(path.join(root, "rsbuild.config.mjs"), rsbuildConfig());
  return root;
}

test("the library is one module with the CSS in it, which takes the shared modules from the registry", async () => {
  const root = pluginRoot();
  const { outDir } = await buildLibrary(root);
  assert.equal(outDir, path.join(root, "dist/lib"));
  assert.deepEqual(readdirSync(outDir).sort(), ["index.js", "manifest.json"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(outDir, "manifest.json"), "utf8")), { id: "a", sdkVersion: SDK_VERSION, entry: "index.js" });
  const library = readFileSync(path.join(outDir, "index.js"), "utf8");
  for (const name of ["react", "react/jsx-runtime"]) {
    assert.ok(library.includes(`globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`), name);
  }
  assert.doesNotMatch(library, /^import\s/m);
  assert.match(library, /a__root-/);
  assert.ok(library.includes("~freq = 440;"));
  assert.ok(!existsSync(path.join(root, "dist/frontend")));
});

test("the library takes the rules of rsbuild.config.ts and the .env files of production, and nothing of the page alone", async () => {
  const root = pluginRoot();
  const page = `source: { define: { GREETING: JSON.stringify("from-rsbuild-config") }, preEntry: "./src/page.js" },
  tools: { htmlPlugin: { title: "the page" } },`;
  writeFileSync(path.join(root, "rsbuild.config.mjs"), rsbuildConfig(page));
  writeFileSync(path.join(root, "src/page.js"), `document.title = "only for the page";\n`);
  writeFileSync(path.join(root, ".env.production"), "PUBLIC_NAME=from-env-production\n");
  writeFileSync(
    path.join(root, "src/Slider.tsx"),
    `export default function Slider() {
  return <div>{GREETING} {import.meta.env.PUBLIC_NAME} {typeof SCLANG_RPC_URL === "string" ? SCLANG_RPC_URL : "no url"}</div>;
}
`,
  );
  const { outDir } = await buildLibrary(root);
  const library = readFileSync(path.join(outDir, "index.js"), "utf8");
  assert.ok(library.includes("from-rsbuild-config"));
  assert.ok(library.includes("from-env-production"));
  assert.ok(!library.includes("only for the page"));
  assert.ok(!library.includes("ws://127.0.0.1"));
  assert.deepEqual(readdirSync(outDir).sort(), ["index.js", "manifest.json"]);
});

test("a build empties dist/lib, and a watch build keeps the files of its folder until it writes over them", async () => {
  const root = pluginRoot();
  const outDir = path.join(root, "dist/lib");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "notes.txt"), "old\n");
  await buildLibrary(root);
  assert.ok(!existsSync(path.join(outDir, "notes.txt")));
  writeFileSync(path.join(outDir, "notes.txt"), "kept\n");
  writeFileSync(path.join(outDir, "index.js"), "old\n");
  const library = await buildLibrary(root, { watch: true });
  try {
    // The watch build returns before its first compile ends.
    for (let i = 0; i < 100 && readFileSync(path.join(outDir, "index.js"), "utf8") === "old\n"; i++) await sleep(100);
    assert.notEqual(readFileSync(path.join(outDir, "index.js"), "utf8"), "old\n");
    assert.equal(readFileSync(path.join(outDir, "notes.txt"), "utf8"), "kept\n");
    assert.ok(existsSync(path.join(outDir, "manifest.json")));
  } finally {
    await library.close();
  }
});

test("a plugin without plugin.config.ts gives an error with its path, before its rsbuild.config.ts", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-library-"));
  await assert.rejects(buildLibrary(root), { message: `${path.join(root, "plugin.config.ts")} does not exist` });
});

test("a plugin without rsbuild.config.ts gives an error with its path", async () => {
  const root = pluginRoot();
  rmSync(path.join(root, "rsbuild.config.mjs"));
  await assert.rejects(buildLibrary(root), { message: `${path.join(root, "rsbuild.config.ts")} does not exist` });
});
