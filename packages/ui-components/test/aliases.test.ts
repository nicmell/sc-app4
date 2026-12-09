import assert from "node:assert/strict";

import { test } from "@rstest/core";

import components from "../components.json" with { type: "json" };
import packageJson from "../package.json" with { type: "json" };

test("every alias of components.json has an export, so a file that the shadcn CLI writes there loads in the app", () => {
  const prefixes = Object.keys(packageJson.exports)
    .filter((key) => key.endsWith("/*"))
    .map((key) => key.slice(0, -1));
  const missing = Object.values(components.aliases).filter((alias) => {
    const subpath = `./${alias.slice(`${packageJson.name}/`.length)}/`;
    return !prefixes.some((prefix) => subpath.startsWith(prefix));
  });
  assert.deepEqual(missing, []);
});
