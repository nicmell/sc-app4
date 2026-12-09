import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { createRsbuild } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { createRslib } from "@rslib/core";

import { SDK_VERSION, SHARED_GLOBAL } from "../../src/plugin.ts";
import { pluginLibrary } from "../../src/rstack/library.ts";
import { temporaryFolder, waitFor, writeFiles } from "../helpers.ts";

import type { RslibConfig } from "@rslib/core";
import type { TestContext } from "node:test";

const PLUGIN_CONFIG = `export default {
  id: "a",
  includePaths: ["sclang"],
  widgets: [{ id: "a.slider", slot: "panel", title: "A", component: "./src/Slider.tsx" }],
};
`;

/**
 * The folder of a plugin: plugin.config.ts, a component with its CSS Module and a dependency of its own, a folder of
 * sclang code, and the entry of the page alone.
 */
function pluginRoot(t: TestContext) {
  return writeFiles(temporaryFolder(t, "rstack-library"), {
    // The autoExternal of Rslib would leave an import of each dependency. Without "type": "module", its autoExtension
    // would name the library index.mjs.
    "package.json": `{ "name": "a", "private": true, "dependencies": { "react": "^19.0.0", "local-dep": "1.0.0" } }\n`,
    "node_modules/local-dep/package.json": `{ "name": "local-dep", "version": "1.0.0", "type": "module", "exports": "./index.js" }\n`,
    "node_modules/local-dep/index.js": `export const greeting = "from local-dep";\n`,
    "plugin.config.ts": PLUGIN_CONFIG,
    "src/Slider.tsx": `import { useState } from "react";
import { greeting } from "local-dep";
import styles from "./Slider.module.css";

export default function Slider() {
  const [value] = useState(1);
  return <div className={styles.root}>{greeting} {value}</div>;
}
`,
    "src/Slider.module.css": ".root { color: red; }\n",
    "src/index.tsx": `document.title = "only for the page";\n`,
    "sclang/classes/A.sc": "A {}\n",
    "sclang/apis/a.rpc.scd": "()\n",
  });
}

/** Builds the library of the plugin in `root`, as rs lib does with the define.lib() of the example, with `config` over it. */
async function buildLibrary(
  root: string,
  {
    watch = false,
    config = {},
  }: { watch?: boolean; config?: RslibConfig } = {},
) {
  const rslib = await createRslib({
    cwd: root,
    config: {
      output: { target: "web" },
      plugins: [pluginReact(), pluginLibrary()],
      logLevel: "warn",
      ...config,
    },
  });
  return await rslib.build({ watch });
}

const read = (root: string, file: string) =>
  readFileSync(path.join(root, "dist/lib", file), "utf8");

test("the library is one module with its CSS and its dependencies, which takes the shared modules from the registry, next to its manifest and its sclang code", async (t) => {
  const root = pluginRoot(t);
  const build = await buildLibrary(root);
  await build.close();
  assert.deepEqual(readdirSync(path.join(root, "dist/lib")).toSorted(), [
    "index.js",
    "manifest.json",
    "sclang",
  ]);
  assert.deepEqual(JSON.parse(read(root, "manifest.json")), {
    id: "a",
    sdkVersion: SDK_VERSION,
    entry: "index.js",
    includePaths: ["sclang"],
  });
  assert.equal(read(root, "sclang/classes/A.sc"), "A {}\n");
  assert.equal(read(root, "sclang/apis/a.rpc.scd"), "()\n");
  const library = read(root, "index.js");
  for (const name of ["react", "react/jsx-runtime"]) {
    assert.ok(
      library.includes(
        `globalThis[${JSON.stringify(SHARED_GLOBAL)}][${JSON.stringify(name)}]`,
      ),
      name,
    );
  }
  assert.doesNotMatch(library, /^import\s/mu);
  assert.ok(library.includes("from local-dep"));
  assert.match(library, /color:\s*red/u);
  assert.match(library, /a__root-/u);
  assert.ok(!library.includes("A {}"));
  assert.ok(!library.includes("only for the page"));
  assert.ok(!existsSync(path.join(root, "dist/frontend")));
});

test("a build removes the other files of dist/lib, and keeps index.js, manifest.json and the copies of the include paths, which the app reads, until it writes over them", async (t) => {
  const root = writeFiles(pluginRoot(t), {
    "dist/lib/index.js": "old index\n",
    "dist/lib/manifest.json": "old manifest\n",
    "dist/lib/notes.txt": "old notes\n",
    "dist/lib/sclang/classes/A.sc": "A {}\n",
    "src/Slider.tsx": "export default function Slider( {\n",
  });
  await assert.rejects(buildLibrary(root, { config: { logLevel: "silent" } }));
  assert.ok(!existsSync(path.join(root, "dist/lib/notes.txt")));
  assert.equal(read(root, "sclang/classes/A.sc"), "A {}\n");
  assert.equal(read(root, "index.js"), "old index\n");
  assert.equal(read(root, "manifest.json"), "old manifest\n");
});

test("a build removes from the copy of an include path what left the plugin: sclang would compile an old class", async (t) => {
  const root = writeFiles(pluginRoot(t), {
    "dist/lib/sclang/classes/Old.sc": "Old {}\n",
    "dist/lib/sclang/old/Older.sc": "Older {}\n",
  });
  const build = await buildLibrary(root);
  await build.close();
  assert.deepEqual(readdirSync(path.join(root, "dist/lib/sclang")).toSorted(), [
    "apis",
    "classes",
  ]);
  assert.deepEqual(readdirSync(path.join(root, "dist/lib/sclang/classes")), [
    "A.sc",
  ]);
});

test("a watch build builds the library again at each change of a component, and copies a changed class again", async (t) => {
  const root = pluginRoot(t);
  const library = await buildLibrary(root, { watch: true });
  try {
    // The watch build returns before its first compile ends.
    assert.ok(
      await waitFor(
        () =>
          existsSync(path.join(root, "dist/lib/manifest.json")) &&
          read(root, "index.js").includes("a__root-"),
      ),
    );
    writeFiles(root, {
      "src/Slider.tsx":
        "export default function Slider() {\n  return <p>the second build</p>;\n}\n",
    });
    assert.ok(
      await waitFor(() => read(root, "index.js").includes("the second build")),
      "the watch build did not build again",
    );
    writeFiles(root, { "sclang/classes/A.sc": "A { *second { ^2 } }\n" });
    assert.ok(
      await waitFor(() => read(root, "sclang/classes/A.sc").includes("second")),
      "the watch build did not copy the class again",
    );
    renameSync(
      path.join(root, "sclang/classes/A.sc"),
      path.join(root, "sclang/classes/B.sc"),
    );
    const classes = path.join(root, "dist/lib/sclang/classes");
    assert.ok(
      await waitFor(() => readdirSync(classes).join(",") === "B.sc"),
      `the watch build left ${readdirSync(classes).join(", ")}`,
    );
  } finally {
    await library.close();
  }
});

test("a library whose target is not web gives an error that names the fix", async (t) => {
  await assert.rejects(
    buildLibrary(pluginRoot(t), { config: { output: {} } }),
    {
      message:
        'pluginLibrary: the library runs in the page of the app, so define.lib() needs output: { target: "web" }, not "node"',
    },
  );
});

test("a plugin.config.ts that is missing or not valid gives an error with its path", async (t) => {
  const missing = temporaryFolder(t, "rstack-library");
  await assert.rejects(buildLibrary(missing), {
    message: `${path.join(missing, "plugin.config.ts")} does not exist`,
  });
  const root = writeFiles(pluginRoot(t), {
    "plugin.config.ts": PLUGIN_CONFIG.replace('["sclang"]', '["missing"]'),
  });
  await assert.rejects(buildLibrary(root), {
    message: `${path.join(root, "plugin.config.ts")}: the include path missing is not a folder`,
  });
});

test("in Rsbuild, pluginLibrary throws: it goes in define.lib()", async (t) => {
  const rsbuild = await createRsbuild({
    cwd: pluginRoot(t),
    config: { plugins: [pluginLibrary()], logLevel: "warn" },
  });
  await assert.rejects(rsbuild.initConfigs(), {
    message:
      "pluginLibrary builds the library: it goes in define.lib(), not in define.app()",
  });
});
