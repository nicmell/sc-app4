import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { test } from "@rstest/core";

import { temporaryFolder, writeFiles } from "./helpers.ts";

/** The CLI, from its TypeScript sources. */
const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

test("an unknown command prints the usage and exits with 2, instead of doing nothing", () => {
  const child = spawnSync(
    process.execPath,
    ["--conditions=source", "src/cli.ts", "dve"],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" },
  );
  assert.equal(child.status, 2, child.stderr);
  assert.match(child.stderr, /^usage: /mu);
});

test("sclang runs sclang -i rpc with the include paths of plugin.config.ts, the port of bridge.config.json and the arguments after it, and exits with its code", () => {
  const root = writeFiles(temporaryFolder("sclang"), {
    "plugin.config.ts": `export default {
  id: "a",
  includePaths: ["sclang", "more"],
  widgets: {
    "a.w": { slot: "panel", title: "A", component: async () => await import("./src/A.tsx") },
  },
};
`,
    "src/A.tsx": "export default function A() {\n  return null;\n}\n",
    "sclang/A.sc": "A {}\n",
    "more/B.sc": "B {}\n",
    "bridge.config.json": JSON.stringify({ sclang: "127.0.0.1:57140" }),
    // The fake sclang writes SCLANG_RPC_PORT and its arguments, one a line, next to itself.
    "fake/sclang": `#!/bin/sh\nprintf '%s\\n' "$SCLANG_RPC_PORT" "$@" > "$(dirname "$0")/args"\nexit 3\n`,
  });
  chmodSync(path.join(root, "fake/sclang"), 0o755);
  const child = spawnSync(
    process.execPath,
    ["--conditions=source", CLI, "sclang", "--include-path", "/extra"],
    {
      cwd: root,
      env: { ...process.env, SCLANG: path.join(root, "fake/sclang") },
      encoding: "utf8",
    },
  );
  assert.equal(child.status, 3, child.stderr);
  // The CLI takes its root from its folder, which macOS gives through its real path.
  const real = realpathSync(root);
  assert.deepEqual(
    readFileSync(path.join(root, "fake/args"), "utf8").trimEnd().split("\n"),
    [
      "57140",
      "-i",
      "rpc",
      "-u",
      "57140",
      "--include-path",
      path.join(real, "sclang"),
      "--include-path",
      path.join(real, "more"),
      "--include-path",
      "/extra",
    ],
  );
});
