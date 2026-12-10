import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { test } from "@rstest/core";

test("an unknown command prints the usage and exits with 2, instead of doing nothing", () => {
  const child = spawnSync(
    process.execPath,
    ["--conditions=source", "src/cli.ts", "dve"],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" },
  );
  assert.equal(child.status, 2, child.stderr);
  assert.match(child.stderr, /^usage: /mu);
});
