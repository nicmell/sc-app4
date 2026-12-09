import assert from "node:assert/strict";
import { existsSync, symlinkSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { checkPlugin } from "../../src/rstack/config.ts";
import {
  pluginConfig,
  slider,
  temporaryFolder,
  writeFiles,
} from "../helpers.ts";

import type { TestContext } from "node:test";

/** The folder of a plugin, with a component and a folder of sclang classes. */
function pluginRoot(t: TestContext) {
  return writeFiles(temporaryFolder(t, "config"), {
    "src/Slider.tsx": "export default function Slider() { return null; }\n",
    "sclang/classes/A.sc": "A {}\n",
  });
}

test("the configuration names its problems, with the path of plugin.config.ts", (t) => {
  const cases: [object, RegExp][] = [
    [{ id: "" }, /id is missing/u],
    [
      { id: "A" },
      /id must be lowercase letters, digits and dashes, with a letter first, not "A"/u,
    ],
    [{ id: "1a" }, /id must be lowercase letters/u],
    [{ id: "a b" }, /id must be lowercase letters/u],
    [{ widgets: [null] }, /widgets\[0\] must be an object with an id/u],
    [
      { widgets: [{ ...slider, component: undefined }] },
      /the component of the widget a\.slider must be a string/u,
    ],
    [
      { widgets: [{ ...slider, title: 5 }] },
      /the title of the widget a\.slider must be a string/u,
    ],
    [
      { widgets: [{ ...slider, slot: "sidebar" }] },
      /names the slot sidebar, and the slots are panel/u,
    ],
    [{ widgets: [slider, slider] }, /the widget a\.slider appears twice/u],
    [
      { widgets: [{ ...slider, component: "./src/Missing.tsx" }] },
      /\.\/src\/Missing\.tsx, does not exist/u,
    ],
    [
      { main: "main.scd" },
      /main is gone: list the folders of the sclang code of the plugin in includePaths/u,
    ],
    [
      { includePaths: "sclang" },
      /includePaths must be a list of folders, not "sclang"/u,
    ],
    [{ includePaths: [1] }, /includePaths must hold paths, not 1/u],
    [
      { includePaths: ["missing"] },
      /the include path missing is not a folder/u,
    ],
    [
      { includePaths: ["sclang/classes/A.sc"] },
      /the include path sclang\/classes\/A\.sc is not a folder/u,
    ],
    [
      { includePaths: ["."] },
      /the include path \. must be a folder inside the plugin/u,
    ],
    [
      { includePaths: [".."] },
      /the include path \.\. must be a folder inside the plugin/u,
    ],
    [
      { includePaths: ["/tmp"] },
      /the include path \/tmp must be a folder inside the plugin/u,
    ],
    [
      { includePaths: ["sclang", "sclang/classes"] },
      /the include paths sclang and sclang\/classes overlap/u,
    ],
    [
      { includePaths: ["sclang", "./sclang/"] },
      /the include paths sclang and \.\/sclang\/ overlap/u,
    ],
    [
      { bridge: { wsPort: 4000 } },
      /the bridge is now an option of pluginBridge in rstack\.config\.ts/u,
    ],
    [
      { dev: { wsPort: 4000 } },
      /the bridge is now an option of pluginBridge in rstack\.config\.ts/u,
    ],
  ];
  for (const [more, problem] of cases) {
    const root = pluginRoot(t);
    assert.throws(
      () => checkPlugin(pluginConfig(more), root),
      (error: Error) =>
        error.message.startsWith(path.join(root, "plugin.config.ts")) &&
        problem.test(error.message),
      JSON.stringify(more),
    );
  }
});

test("two include paths that reach one folder through a link, or another case of its name, overlap", (t) => {
  const root = pluginRoot(t);
  symlinkSync(path.join(root, "sclang"), path.join(root, "linked"));
  assert.throws(
    () =>
      checkPlugin(
        pluginConfig({ includePaths: ["sclang", "linked/classes"] }),
        root,
      ),
    /the include paths sclang and linked\/classes overlap/u,
  );
  if (!existsSync(path.join(root, "SCLANG"))) {
    t.skip("the file system tells the case of the names apart");
    return;
  }
  assert.throws(
    () =>
      checkPlugin(
        pluginConfig({ includePaths: ["sclang", "Sclang/classes"] }),
        root,
      ),
    /the include paths sclang and Sclang\/classes overlap/u,
  );
});

test("the include paths come out relative to the root, with / between their names", (t) => {
  const root = writeFiles(pluginRoot(t), { "lib/sc/B.sc": "B {}\n" });
  assert.deepEqual(
    checkPlugin(pluginConfig({ includePaths: ["./sclang/", "lib/sc"] }), root)
      .includePaths,
    ["sclang", "lib/sc"],
  );
  assert.deepEqual(checkPlugin(pluginConfig(), root).includePaths, []);
});
