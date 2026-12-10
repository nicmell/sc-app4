import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { onTestFinished, test } from "@rstest/core";
import { Window } from "happy-dom";
import * as React from "react";
import { createElement } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToString } from "react-dom/server";
import { isRecord } from "sclang-rpc";

import { buildLibrary } from "../src/commands.ts";
import { isPluginConfig, SDK_VERSION, SHARED_GLOBAL } from "../src/plugin.ts";

import { temporaryFolder, waitFor, writeFiles } from "./helpers.ts";

/**
 * The rslib.config.mjs of a plugin: the React plugin of Rsbuild, by its URL, because the temporary folder of the plugin
 * has no node_modules for it, with `more` over it.
 */
function rslibConfig(more: Record<string, unknown> = {}): string {
  return `import { pluginReact } from ${JSON.stringify(import.meta.resolve("@rsbuild/plugin-react"))};

export default { plugins: [pluginReact()], logLevel: "warn", ...${JSON.stringify(more)} };
`;
}

const PLUGIN_CONFIG = `export default {
  id: "a",
  includePaths: ["sclang"],
  widgets: {
    "a.slider": { slot: "panel", title: "A", component: async () => await import("./src/Slider.tsx") },
  },
};
`;

/**
 * The folder of a plugin: plugin.config.ts, its rslib.config.mjs with `more`, a component with its CSS Module and a
 * dependency of its own, a folder of sclang code, and the entry of the page alone.
 */
function pluginRoot(more: Record<string, unknown> = {}) {
  return writeFiles(temporaryFolder("library"), {
    // The autoExternal of Rslib would leave an import of each dependency. Without "type": "module", its autoExtension
    // would name the library index.mjs.
    "package.json": `{ "name": "a", "private": true, "dependencies": { "react": "^19.0.0", "local-dep": "1.0.0" } }\n`,
    "node_modules/local-dep/package.json": `{ "name": "local-dep", "version": "1.0.0", "type": "module", "exports": "./index.js" }\n`,
    "node_modules/local-dep/index.js": `export const greeting = "from local-dep";\n`,
    "plugin.config.ts": PLUGIN_CONFIG,
    "rslib.config.mjs": rslibConfig(more),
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

const read = (root: string, file: string) =>
  readFileSync(path.join(root, "dist/lib", file), "utf8");

test("the built widget renders from one index.js with the React of the page, its own dependency and its CSS, next to the manifest and the sclang code", async () => {
  const root = pluginRoot();
  const build = await buildLibrary(root);
  await build.close();
  for (const file of [
    "index.js",
    "manifest.json",
    "sclang/classes/A.sc",
    "sclang/apis/a.rpc.scd",
  ]) {
    assert.ok(existsSync(path.join(root, "dist/lib", file)), file);
  }
  assert.deepEqual(
    readdirSync(path.join(root, "dist/lib")).filter((name) =>
      name.endsWith(".js"),
    ),
    ["index.js"],
  );
  assert.partialDeepStrictEqual(JSON.parse(read(root, "manifest.json")), {
    id: "a",
    sdkVersion: SDK_VERSION,
    entry: "index.js",
    includePaths: ["sclang"],
  });

  const page = new Window();
  const globals = globalThis as Record<string, unknown>;
  Object.assign(globals, {
    window: page,
    document: page.document,
    [SHARED_GLOBAL]: { react: React, "react/jsx-runtime": jsxRuntime },
  });
  onTestFinished(async () => {
    for (const name of ["window", "document", SHARED_GLOBAL]) {
      Reflect.deleteProperty(globals, name);
    }
    await page.happyDOM.close();
  });
  // In the plugins folder of the app, as in the page, no node_modules resolves a bare import.
  const plugins = temporaryFolder("library-app");
  cpSync(path.join(root, "dist/lib"), plugins, { recursive: true });
  const library: unknown = await import(
    /* webpackIgnore: true */ pathToFileURL(path.join(plugins, "index.js")).href
  );
  const config = isRecord(library) ? library["default"] : undefined;
  assert.ok(isPluginConfig(config), "no PluginConfig");
  const [widget] = Object.values(config.widgets);
  assert.ok(widget, "no widget");
  const { default: Slider } = await widget.component();
  page.document.body.innerHTML = renderToString(createElement(Slider));
  const element = page.document.body.firstElementChild;
  assert.equal(element.textContent, "from local-dep 1");
  assert.match(element.className, /^a__/u);
  assert.equal(page.getComputedStyle(element).color, "red");
});

test("a build removes the other files of dist/lib, and keeps index.js, manifest.json and the copies of the include paths, which the app reads, until it writes over them", async () => {
  const root = writeFiles(pluginRoot({ logLevel: "silent" }), {
    "dist/lib/index.js": "old index\n",
    "dist/lib/manifest.json": "old manifest\n",
    "dist/lib/notes.txt": "old notes\n",
    "dist/lib/sclang/classes/A.sc": "A {}\n",
    "src/Slider.tsx": "export default function Slider( {\n",
  });
  await assert.rejects(buildLibrary(root));
  assert.ok(!existsSync(path.join(root, "dist/lib/notes.txt")));
  assert.equal(read(root, "sclang/classes/A.sc"), "A {}\n");
  assert.equal(read(root, "index.js"), "old index\n");
  assert.equal(read(root, "manifest.json"), "old manifest\n");
});

test("a build removes from the copy of an include path what left the plugin: sclang would compile an old class", async () => {
  const root = writeFiles(pluginRoot(), {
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

test("a watch build builds the library again at each change of a component, and copies a changed class again", async () => {
  const root = pluginRoot();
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

test("rslib.config.ts runs with the values of .env and the command build, as under the CLI of Rslib", async () => {
  const root = writeFiles(pluginRoot(), {
    ".env": "SC_APP_TEST_LIBRARY_ENV=from-env\n",
    "rslib.config.mjs": `import { pluginReact } from ${JSON.stringify(import.meta.resolve("@rsbuild/plugin-react"))};

export default ({ command }) => ({
  plugins: [pluginReact()],
  logLevel: "warn",
  source: {
    define: { FROM_CONFIG: JSON.stringify((process.env.SC_APP_TEST_LIBRARY_ENV ?? "missing") + " " + command) },
  },
});
`,
    "src/Slider.tsx":
      "export default function Slider() {\n  return <p>{FROM_CONFIG}</p>;\n}\n",
  });
  onTestFinished(() => {
    Reflect.deleteProperty(process.env, "SC_APP_TEST_LIBRARY_ENV");
  });
  const build = await buildLibrary(root);
  await build.close();
  assert.match(read(root, "index.js"), /from-env build/u);
});

test("an rslib.config.ts that sets a target other than web fails, instead of a library without its CSS", async () => {
  await assert.rejects(
    buildLibrary(
      pluginRoot({ output: { target: "node" }, logLevel: "silent" }),
    ),
  );
});

/** A package ui-components in the node_modules of a plugin, where its portal: link puts it. */
const UI_COMPONENTS = {
  "node_modules/ui-components/package.json": `{ "name": "ui-components", "version": "0.1.0", "type": "module", "exports": { ".": "./index.js", "./styles.css": "./styles.css" } }\n`,
  "node_modules/ui-components/index.js": "export const Knob = () => null;\n",
  "node_modules/ui-components/styles.css": ":root { --background: white; }\n",
};

test("a library whose component imports the sheet of ui-components fails, instead of a second sheet in the page of the app", async () => {
  const root = writeFiles(pluginRoot({ logLevel: "silent" }), {
    ...UI_COMPONENTS,
    "src/Slider.tsx": `import "ui-components/styles.css";

export default function Slider() {
  return <p>slider</p>;
}
`,
  });
  await assert.rejects(buildLibrary(root));
});

test("a library whose CSS Module imports the sheet of ui-components fails, instead of a second sheet in the page of the app", async () => {
  const root = writeFiles(pluginRoot({ logLevel: "silent" }), {
    ...UI_COMPONENTS,
    "src/Slider.module.css": `@import "ui-components/styles.css";\n.root { color: red; }\n`,
  });
  await assert.rejects(buildLibrary(root));
});
