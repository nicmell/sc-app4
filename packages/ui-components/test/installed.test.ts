import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { test } from "@rstest/core";

import installed from "../installed.json" with { type: "json" };

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The files of the folder `folder` of the package and of its subfolders, relative to the package, with / between names. */
function filesOf(folder: string): string[] {
  return readdirSync(path.join(ROOT, folder), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(ROOT, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    );
}

test("every copied file of src/components belongs to one item of installed.json, and every file of an item exists", () => {
  const listed = Object.values(installed).flat();
  const copied = [
    ...filesOf("src/components/ui"),
    ...filesOf("src/components/audio-ui"),
  ];
  assert.deepEqual(new Set(listed), new Set(copied));
  assert.equal(new Set(listed).size, listed.length, "a file of two items");
});
