import assert from "node:assert/strict";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createInstance } from "@module-federation/runtime";
import { onTestFinished, test } from "@rstest/core";
import { GlobalWindow } from "happy-dom";
import * as React from "react";
import { createElement } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToString } from "react-dom/server";
import { isRecord } from "sclang-rpc";

import { buildLibrary } from "../src/commands.ts";
import { SDK_VERSION } from "../src/plugin.ts";

import { temporaryFolder, waitFor, writeFiles } from "./helpers.ts";

import type { ModuleFederationRuntimePlugin } from "@module-federation/runtime";
import type { RemoteEntryExports } from "@module-federation/runtime/types";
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
    "a.slider": {
      title: "A",
      fields: {
        level: { type: "number", label: "Level", min: 0, max: 1, optional: true },
        mode: { type: "select", options: [{ label: "On", value: true }, { label: "Off", value: false }] },
      },
      defaultProps: { level: null, mode: true },
      component: async () => await import("./src/Slider.tsx"),
    },
    "a.knob": { title: "K", component: async () => await import("./src/Knob.tsx") },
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
    // Module Federation fails on a plugin without a package.json. With autoExternal, Rslib would leave an import of
    // each of its dependencies.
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

/** The JS files that the mf-manifest.json of the library of the plugin in `root` names for the expose of `id`. */
function exposeFiles(root: string, id: string): string[] {
  const manifest: unknown = JSON.parse(read(root, "mf-manifest.json"));
  const exposes: unknown[] =
    isRecord(manifest) && Array.isArray(manifest["exposes"])
      ? manifest["exposes"]
      : [];
  const expose = exposes.find((item) => isRecord(item) && item["name"] === id);
  const assets = isRecord(expose) ? expose["assets"] : undefined;
  const js = isRecord(assets) ? assets["js"] : undefined;
  const files: unknown = isRecord(js) ? js["sync"] : undefined;
  assert.ok(
    Array.isArray(files) && files.every((file) => typeof file === "string"),
    `the manifest names no JS for ${id}`,
  );
  return files;
}

/** The code of the expose of the widget `a.slider` in the library of the plugin in `root`, or "" until it exists. */
function sliderCode(root: string): string {
  try {
    return exposeFiles(root, "a.slider")
      .map((file) => read(root, file))
      .join("\n");
  } catch {
    return "";
  }
}

/**
 * The runtime plugin that runs the remote entry of a library as a script of `page`, as the runtime does in the page of
 * the app. The runtime in this process chose Node when the build loaded it, before `page` existed.
 */
function pageScripts(page: GlobalWindow): ModuleFederationRuntimePlugin {
  return {
    name: "page-scripts",
    loadEntry: async ({ remoteInfo }) => {
      const script = page.document.createElement("script");
      script.src = remoteInfo.entry;
      const loaded = new Promise((resolve, reject) => {
        script.addEventListener("load", resolve);
        script.addEventListener("error", reject);
      });
      page.document.head.append(script);
      await loaded;
      const container: unknown = Reflect.get(
        globalThis,
        remoteInfo.entryGlobalName,
      );
      assert.ok(isContainer(container), `${remoteInfo.entry} set no container`);
      return container;
    },
  };
}

/** Whether `value` is the container of a remote, with its `init` and its `get`. */
function isContainer(value: unknown): value is RemoteEntryExports {
  return (
    isRecord(value) &&
    typeof value["init"] === "function" &&
    typeof value["get"] === "function"
  );
}

/** Whether `value` is the module of a widget: its default export is a function component. */
function isWidgetModule(
  value: unknown,
): value is { default: ComponentType; shared?: unknown } {
  return isRecord(value) && typeof value["default"] === "function";
}

/**
 * The page of the app, with the library of the plugin `id` in `root` in its plugins folder: it runs the scripts of the
 * library, loads its sheets, and gives it the React of this process. The test removes the page at its end, with the
 * globals that the page and the library added.
 */
function openPage(root: string, id: string) {
  const globals = globalThis as Record<PropertyKey, unknown>;
  const before = new Set(Reflect.ownKeys(globals));
  const { fetch } = globalThis;
  const folder = `http://127.0.0.1:57131/plugins/${id}/`;
  const page = new GlobalWindow({
    url: "http://localhost:1420/",
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      enableCSSFileLoading: true,
      fetch: {
        virtualServers: [
          { url: folder, directory: path.join(root, "dist/lib") },
        ],
      },
    },
  });
  Object.assign(globals, {
    window: page,
    document: page.document,
    HTMLScriptElement: page.HTMLScriptElement,
    fetch: page.fetch.bind(page),
  });
  onTestFinished(async () => {
    for (const key of Reflect.ownKeys(globals)) {
      if (!before.has(key)) {
        Reflect.deleteProperty(globals, key);
      }
    }
    Object.assign(globals, { fetch });
    await page.happyDOM.abort();
    page.close();
  });
  const shareConfig = { singleton: true, requiredVersion: false } as const;
  const federation = createInstance({
    name: "page",
    remotes: [{ name: id, entry: `${folder}mf-manifest.json` }],
    shared: {
      react: { version: React.version, lib: () => React, shareConfig },
      "react/jsx-runtime": {
        version: React.version,
        lib: () => jsxRuntime,
        shareConfig,
      },
    },
    plugins: [pageScripts(page)],
  });
  return { page, federation };
}

test("each widget of the manifest renders from its expose, with the React of the page, its own dependency and its CSS, and the widgets share one instance of a module that both import", async () => {
  const root = pluginRoot();
  const build = await buildLibrary(root);
  await build.close();
  for (const file of [
    "mf-manifest.json",
    "sclang/classes/A.sc",
    "sclang/apis/a.rpc.scd",
  ]) {
    assert.ok(existsSync(path.join(root, "dist/lib", file)), file);
  }
  assert.partialDeepStrictEqual(JSON.parse(read(root, "mf-manifest.json")), {
    name: "a",
    metaData: {
      scApp: {
        sdkVersion: SDK_VERSION,
        includePaths: ["sclang"],
        widgets: {
          "a.slider": { title: "A" },
          "a.knob": { title: "K" },
        },
      },
    },
  });

  const { page, federation } = openPage(root, "a");
  const slider = await federation.loadRemote<unknown>("a/a.slider");
  const knob = await federation.loadRemote<unknown>("a/a.knob");
  assert.ok(
    isWidgetModule(slider),
    "the expose of a.slider exports no component",
  );
  assert.ok(isWidgetModule(knob), "the expose of a.knob exports no component");
  assert.ok(isRecord(slider.shared), "a.slider exports no shared module");
  assert.equal(slider.shared, knob.shared);
  page.document.body.innerHTML =
    renderToString(createElement(slider.default)) +
    renderToString(createElement(knob.default));
  // The sheet of each expose loads after its module.
  await page.happyDOM.waitUntilComplete();
  const [sliderElement, knobElement] = page.document.body.children;
  assert.ok(sliderElement && knobElement, "a widget rendered nothing");
  assert.equal(sliderElement.textContent, "from local-dep 1");
  assert.match(sliderElement.className, /^a__/u);
  assert.equal(page.getComputedStyle(sliderElement).color, "red");
  assert.equal(knobElement.textContent, "knob");
  assert.equal(page.getComputedStyle(knobElement).color, "green");
});

test("the manifest holds the fields and the default props of each widget", async () => {
  const root = pluginRoot();
  const build = await buildLibrary(root);
  await build.close();
  const manifest: unknown = JSON.parse(read(root, "mf-manifest.json"));
  const metaData = isRecord(manifest) ? manifest["metaData"] : undefined;
  const scApp = isRecord(metaData) ? metaData["scApp"] : undefined;
  assert.deepEqual(isRecord(scApp) ? scApp["widgets"] : undefined, {
    "a.slider": {
      title: "A",
      fields: {
        level: {
          type: "number",
          label: "Level",
          min: 0,
          max: 1,
          optional: true,
        },
        mode: {
          type: "select",
          options: [
            { label: "On", value: true },
            { label: "Off", value: false },
          ],
        },
      },
      defaultProps: { level: null, mode: true },
    },
    "a.knob": { title: "K", fields: {}, defaultProps: {} },
  });
});

test("refuses a widget with a field or a default prop named id or layout", async () => {
  for (const [name, members] of [
    ["id", `fields: { id: { type: "text" } }`],
    ["layout", "defaultProps: { layout: 1 }"],
  ] as const) {
    const root = writeFiles(pluginRoot({ logLevel: "silent" }), {
      "plugin.config.ts": `export default {
  id: "a",
  widgets: {
    "a.knob": { title: "K", ${members}, component: async () => await import("./src/Knob.tsx") },
  },
};
`,
    });
    await assert.rejects(
      buildLibrary(root),
      new RegExp(String.raw`^(?=.*a\.knob)(?=.*\b${name}\b)`, "u"),
      members,
    );
  }
});

test("a plugin whose id names a global of the page, such as name, leaves that global as it was", async () => {
  const root = writeFiles(pluginRoot(), {
    "plugin.config.ts": `export default {
  id: "name",
  widgets: {
    "name.slider": { slot: "panel", title: "A", component: async () => await import("./src/Slider.tsx") },
  },
};
`,
  });
  const build = await buildLibrary(root);
  await build.close();
  const { federation } = openPage(root, "name");
  Object.assign(globalThis, { name: "the page" });
  const slider = await federation.loadRemote<unknown>("name/name.slider");
  assert.ok(isWidgetModule(slider), "the expose exports no component");
  assert.equal(Reflect.get(globalThis, "name"), "the page");
});

test("the library holds no path of the machine that built it, as text or as a name in its code", async () => {
  const root = pluginRoot();
  const build = await buildLibrary(root);
  await build.close();
  const dependency = fileURLToPath(
    import.meta.resolve("@module-federation/rsbuild-plugin"),
  );
  const modules = dependency.indexOf(`${path.sep}node_modules${path.sep}`);
  assert.ok(modules > 0, `${dependency} is in no node_modules`);
  const folders = [dependency.slice(0, modules), root, realpathSync(root)];
  const texts = folders.flatMap((folder) => [
    folder,
    folder.replaceAll(/[^\w$]/gu, "_"),
  ]);
  const scripts = readdirSync(path.join(root, "dist/lib")).filter((file) =>
    file.endsWith(".js"),
  );
  assert.ok(scripts.length > 0, "the library holds no script");
  for (const file of scripts) {
    const code = read(root, file);
    for (const text of texts) {
      assert.ok(!code.includes(text), `${file} holds ${text}`);
    }
  }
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

test("a widget whose id holds a character that a URL does not keep, such as #, stops the build, with its id, instead of an expose that never loads", async () => {
  const root = writeFiles(pluginRoot({ logLevel: "silent" }), {
    "plugin.config.ts": `export default {
  id: "a",
  widgets: {
    "a.k#b": { slot: "panel", title: "K", component: async () => await import("./src/Knob.tsx") },
  },
};
`,
  });
  await assert.rejects(buildLibrary(root), /a\.k#b/u);
});

test("a widget whose id holds _ and - builds", async () => {
  const root = writeFiles(pluginRoot(), {
    "plugin.config.ts": `export default {
  id: "a",
  widgets: {
    "a.wide_slider": { slot: "panel", title: "A", component: async () => await import("./src/Slider.tsx") },
    "a.big-knob": { slot: "panel", title: "K", component: async () => await import("./src/Knob.tsx") },
  },
};
`,
  });
  const build = await buildLibrary(root);
  await build.close();
});

test("a build that fails leaves dist/lib as it was, so the old manifest keeps the files that it names", async () => {
  const old = {
    "dist/lib/mf-manifest.json": "old manifest\n",
    "dist/lib/a.js": "old remote entry\n",
    "dist/lib/__federation_expose_a.slider.js": "old expose\n",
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
    assert.ok(await waitFor(() => sliderCode(root).includes("a__root-")));
    writeFiles(root, {
      "src/Slider.tsx":
        "export default function Slider() {\n  return <p>the second build</p>;\n}\n",
    });
    assert.ok(
      await waitFor(() => sliderCode(root).includes("the second build")),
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
  assert.match(sliderCode(root), /from-env build/u);
});

test("an rslib.config.ts that sets a target other than web fails, instead of a library without its CSS", async () => {
  await assert.rejects(
    buildLibrary(
      pluginRoot({ output: { target: "node" }, logLevel: "silent" }),
    ),
  );
});

test("an rslib.config.ts that sets lib fails, instead of a second library in dist/lib", async () => {
  await assert.rejects(
    buildLibrary(pluginRoot({ lib: [{ format: "esm" }], logLevel: "silent" })),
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

test("a library builds while src/index.tsx, the entry of the page alone, imports the sheet of ui-components, which the library leaves out", async () => {
  const root = writeFiles(pluginRoot(), {
    ...UI_COMPONENTS,
    "src/index.tsx": `import "ui-components/styles.css";\n\ndocument.title = "only for the page";\n`,
  });
  const build = await buildLibrary(root);
  await build.close();
});
