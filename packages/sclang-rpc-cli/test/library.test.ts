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
import { SDK_VERSION, SHARED_GLOBAL } from "../src/plugin.ts";

import { temporaryFolder, waitFor, writeFiles } from "./helpers.ts";

import type { ComponentType } from "react";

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
    "a.knob": { slot: "panel", title: "K", component: async () => await import("./src/Knob.tsx") },
  },
};
`;

/**
 * The folder of a plugin: plugin.config.ts, its rslib.config.mjs with `more`, a component with its CSS Module and a
 * dependency of its own, a second component, a module that both export, a folder of sclang code, and the entry of the
 * page alone.
 */
function pluginRoot(more: Record<string, unknown> = {}) {
  return writeFiles(temporaryFolder("library"), {
    // The autoExternal of Rslib would leave an import of each dependency. Without "type": "module", its autoExtension
    // would name the entries widget-0.mjs.
    "package.json": `{ "name": "a", "private": true, "dependencies": { "react": "^19.0.0", "local-dep": "1.0.0" } }\n`,
    "node_modules/local-dep/package.json": `{ "name": "local-dep", "version": "1.0.0", "type": "module", "exports": "./index.js" }\n`,
    "node_modules/local-dep/index.js": `export const greeting = "from local-dep";\n`,
    "plugin.config.ts": PLUGIN_CONFIG,
    "rslib.config.mjs": rslibConfig(more),
    "src/Slider.tsx": `import { useState } from "react";
import { greeting } from "local-dep";
import styles from "./Slider.module.css";

export { shared } from "./shared.ts";

export default function Slider() {
  const [value] = useState(1);
  return <div className={styles.root}>{greeting} {value}</div>;
}
`,
    "src/Slider.module.css": ".root { color: red; }\n",
    "src/Knob.tsx": `import styles from "./Knob.module.css";

export { shared } from "./shared.ts";

export default function Knob() {
  return <p className={styles.knob}>knob</p>;
}
`,
    "src/Knob.module.css": ".knob { color: green; }\n",
    "src/shared.ts": "export const shared = { widgets: 2 };\n",
    "src/index.tsx": `document.title = "only for the page";\n`,
    "sclang/classes/A.sc": "A {}\n",
    "sclang/apis/a.rpc.scd": "()\n",
  });
}

const read = (root: string, file: string) =>
  readFileSync(path.join(root, "dist/lib", file), "utf8");

/** The entry of the widget `id` in the manifest.json of the library in `folder`. */
function entryOf(folder: string, id: string): string {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(folder, "manifest.json"), "utf8"),
  );
  const widgets = isRecord(manifest) ? manifest["widgets"] : undefined;
  const widget = isRecord(widgets) ? widgets[id] : undefined;
  const entry = isRecord(widget) ? widget["entry"] : undefined;
  assert.ok(typeof entry === "string", `the manifest names no entry for ${id}`);
  return entry;
}

/** The text of the entry of the widget `a.slider` in the library of the plugin in `root`, or "" until it exists. */
function sliderEntry(root: string): string {
  try {
    return read(root, entryOf(path.join(root, "dist/lib"), "a.slider"));
  } catch {
    return "";
  }
}

/** Whether `value` is the module of a widget: its default export is a function component. */
function isWidgetModule(
  value: unknown,
): value is { default: ComponentType; shared?: unknown } {
  return isRecord(value) && typeof value["default"] === "function";
}

test("each widget of the manifest renders from its own entry, with the React of the page, its own dependency and its CSS, and the widgets share one instance of a module that both import", async () => {
  const root = pluginRoot();
  const build = await buildLibrary(root);
  await build.close();
  for (const file of [
    "manifest.json",
    "sclang/classes/A.sc",
    "sclang/apis/a.rpc.scd",
  ]) {
    assert.ok(existsSync(path.join(root, "dist/lib", file)), file);
  }
  assert.partialDeepStrictEqual(JSON.parse(read(root, "manifest.json")), {
    id: "a",
    sdkVersion: SDK_VERSION,
    includePaths: ["sclang"],
    widgets: {
      "a.slider": { slot: "panel", title: "A" },
      "a.knob": { slot: "panel", title: "K" },
    },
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
  const widget = async (id: string): Promise<unknown> =>
    await import(
      /* webpackIgnore: true */ pathToFileURL(
        path.join(plugins, entryOf(plugins, id)),
      ).href
    );
  const slider = await widget("a.slider");
  const knob = await widget("a.knob");
  assert.ok(
    isWidgetModule(slider),
    "the entry of a.slider exports no component",
  );
  assert.ok(isWidgetModule(knob), "the entry of a.knob exports no component");
  assert.ok(isRecord(slider.shared), "a.slider exports no shared module");
  assert.equal(slider.shared, knob.shared);
  page.document.body.innerHTML =
    renderToString(createElement(slider.default)) +
    renderToString(createElement(knob.default));
  const [sliderElement, knobElement] = page.document.body.children;
  assert.ok(sliderElement && knobElement, "a widget rendered nothing");
  assert.equal(sliderElement.textContent, "from local-dep 1");
  assert.match(sliderElement.className, /^a__/u);
  assert.equal(page.getComputedStyle(sliderElement).color, "red");
  assert.equal(knobElement.textContent, "knob");
  assert.equal(page.getComputedStyle(knobElement).color, "green");
});

test("a widget whose component imports no module of its own stops the build, with its id", async () => {
  const root = writeFiles(pluginRoot({ logLevel: "silent" }), {
    "plugin.config.ts": `export default {
  id: "a",
  widgets: {
    "a.inline": { slot: "panel", title: "I", component: async () => ({ default: () => null }) },
  },
};
`,
  });
  await assert.rejects(buildLibrary(root), /a\.inline/u);
});

test("a build that fails leaves dist/lib as it was, so the old entries keep the chunks that they import", async () => {
  const old = {
    "dist/lib/manifest.json": "old manifest\n",
    "dist/lib/widget-0.js": "old entry\n",
    "dist/lib/l.js": "old chunk\n",
    "dist/lib/sclang/classes/A.sc": "A {}\n",
  };
  const root = writeFiles(pluginRoot({ logLevel: "silent" }), {
    ...old,
    "src/Slider.tsx": "export default function Slider( {\n",
  });
  await assert.rejects(buildLibrary(root));
  for (const [file, text] of Object.entries(old)) {
    assert.equal(readFileSync(path.join(root, file), "utf8"), text, file);
  }
});

test("a build that succeeds removes from dist/lib what it did not emit: an old chunk, and a class that left the plugin, which sclang would compile", async () => {
  const root = writeFiles(pluginRoot(), {
    "dist/lib/old.js": "old chunk\n",
    "dist/lib/sclang/classes/Old.sc": "Old {}\n",
    "dist/lib/sclang/old/Older.sc": "Older {}\n",
  });
  const build = await buildLibrary(root);
  await build.close();
  assert.ok(!existsSync(path.join(root, "dist/lib/old.js")));
  assert.deepEqual(readdirSync(path.join(root, "dist/lib/sclang")).toSorted(), [
    "apis",
    "classes",
  ]);
  assert.deepEqual(readdirSync(path.join(root, "dist/lib/sclang/classes")), [
    "A.sc",
  ]);
});

test("a build after a class changes only the case of its name keeps its copy: on macOS, the build writes into the old file, which keeps the old name", async () => {
  const root = pluginRoot();
  const first = await buildLibrary(root);
  await first.close();
  renameSync(
    path.join(root, "sclang/classes/A.sc"),
    path.join(root, "sclang/classes/a.sc"),
  );
  const second = await buildLibrary(root);
  await second.close();
  assert.equal(
    readdirSync(path.join(root, "dist/lib/sclang/classes")).length,
    1,
  );
  assert.equal(read(root, "sclang/classes/a.sc"), "A {}\n");
});

test("a watch build builds the library again at each change of a component, and copies a changed class again", async () => {
  const root = pluginRoot();
  const library = await buildLibrary(root, { watch: true });
  try {
    // The watch build returns before its first compile ends.
    assert.ok(await waitFor(() => sliderEntry(root).includes("a__root-")));
    writeFiles(root, {
      "src/Slider.tsx":
        "export default function Slider() {\n  return <p>the second build</p>;\n}\n",
    });
    assert.ok(
      await waitFor(() => sliderEntry(root).includes("the second build")),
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
  assert.match(sliderEntry(root), /from-env build/u);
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
