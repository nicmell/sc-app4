import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { onTestFinished, test } from "@rstest/core";

import { buildPage, startDev } from "../src/commands.ts";

import {
  freePort,
  listeningPort,
  statusAt,
  temporaryFolder,
  waitFor,
  writeFiles,
} from "./helpers.ts";

/** The URL of `file`, relative to this test, as the literal of an import. */
const source = (file: string) =>
  JSON.stringify(new URL(file, import.meta.url).href);

/** The JSON that `script`, an ES module that a child Node runs in the folder of the package, prints last. */
function runScript(script: string): unknown {
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const child = spawnSync(
    process.execPath,
    ["--conditions=source", "--input-type=module", "--eval", script],
    { cwd, encoding: "utf8" },
  );
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout.trim().split("\n").at(-1) ?? "");
}

/** The rsbuild.config.mjs of a page whose dev server listens on `port`, with `more` over it. */
function rsbuildConfig(port: number, more: Record<string, unknown> = {}) {
  const config = {
    server: { port, strictPort: true },
    logLevel: "warn",
    ...more,
  };
  return `export default ${JSON.stringify(config)};\n`;
}

/**
 * The folder of a plugin: its rsbuild.config.mjs with `more`, its bridge.config.json with `bridge`, and the entry of its
 * page, which reads SCLANG_RPC_URL. Its dev server takes a free port.
 */
async function pluginRoot(
  bridge: Record<string, unknown>,
  more: Record<string, unknown> = {},
) {
  const port = await freePort();
  const root = writeFiles(temporaryFolder("page"), {
    "rsbuild.config.mjs": rsbuildConfig(port, more),
    "bridge.config.json": JSON.stringify(bridge),
    "src/index.js": "console.log(SCLANG_RPC_URL);\n",
  });
  return { root, port };
}

/**
 * Writes `files` under `root`, then again each second until `done` holds, for at most 10 s, and tells whether it did.
 * The dev server starts its watcher of the configuration without waiting for it, so a write right after its start can
 * come before the watcher, which then misses it.
 */
async function rewriteUntil(
  root: string,
  files: Record<string, string>,
  done: () => Promise<boolean>,
): Promise<boolean> {
  let written = 0;
  return await waitFor(async () => {
    if (await done()) {
      return true;
    }
    if (Date.now() - written >= 1000) {
      writeFiles(root, files);
      written = Date.now();
    }
    return false;
  });
}

/** Starts the dev server of the plugin in `root`, which the end of the test closes. */
async function dev(root: string) {
  const running = await startDev(root);
  onTestFinished(async () => {
    await running.close();
  });
  return running;
}

/** The text of the JavaScript files that the build of the page wrote under `root`. */
function builtScripts(root: string): string {
  const output = path.join(root, "dist");
  return readdirSync(output, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(path.join(output, file), "utf8"))
    .join("\n");
}

test("the built page holds SCLANG_RPC_URL, the URL of the bridge at the wsPort of bridge.config.json", async () => {
  const { root } = await pluginRoot({ wsPort: 4000 });
  await buildPage(root);
  assert.match(builtScripts(root), /ws:\/\/127\.0\.0\.1:4000/u);
});

test("the bridge listens while the dev server runs, and its port is free after the close", async () => {
  const wsPort = await freePort();
  const { root } = await pluginRoot({ sclang: "127.0.0.1:57999", wsPort });
  const running = await dev(root);
  assert.equal(await statusAt(wsPort), 426);
  await running.close();
  assert.equal(await statusAt(wsPort), undefined);
});

test("a dev server that fails before it listens starts no bridge, so that its next start finds the port free", async () => {
  const wsPort = await freePort();
  const { root } = await pluginRoot(
    { wsPort },
    { html: { template: "./missing.html" }, logLevel: "silent" },
  );
  // In a child process, because a bridge that the failure left open would keep this process alive.
  const result = runScript(`
import { startDev } from ${source("../src/commands.ts")};
const failed = await startDev(${JSON.stringify(root)}).then(() => false, () => true);
const bridge = await fetch("http://127.0.0.1:${wsPort}/").then(() => true, () => false);
console.log(JSON.stringify({ failed, bridge }));
process.exit(0);
`);
  assert.deepEqual(result, { failed: true, bridge: false });
});

test("a port of the bridge in use stops the start of the dev server, which closes", async () => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  try {
    const { root, port } = await pluginRoot(
      { wsPort: listeningPort(holder) },
      { logLevel: "silent" },
    );
    await assert.rejects(startDev(root), /EADDRINUSE/u);
    await assert.rejects(fetch(`http://localhost:${port}/`));
  } finally {
    holder.close();
  }
});

test("a build starts no bridge", async () => {
  const wsPort = await freePort();
  const { root } = await pluginRoot({ wsPort });
  await buildPage(root);
  assert.equal(await statusAt(wsPort), undefined);
});

test("a change of wsPort in bridge.config.json restarts the dev server, with the bridge on the new port and the old port free", async () => {
  const oldPort = await freePort();
  const { root } = await pluginRoot({
    sclang: "127.0.0.1:57999",
    wsPort: oldPort,
  });
  await dev(root);
  const newPort = await freePort();
  assert.ok(
    await rewriteUntil(
      root,
      {
        "bridge.config.json": JSON.stringify({
          sclang: "127.0.0.1:57999",
          wsPort: newPort,
        }),
      },
      async () => (await statusAt(newPort)) === 426,
    ),
    "no bridge on the new port",
  );
  assert.equal(await statusAt(oldPort), undefined);
});

test("a change of rsbuild.config.ts restarts the dev server on its new port", async () => {
  // The dev server listens on localhost, which can be ::1 and not 127.0.0.1.
  const serves = async (port: number) => {
    try {
      await fetch(`http://localhost:${port}/`);
      return true;
    } catch {
      return false;
    }
  };
  const { root, port } = await pluginRoot({ wsPort: await freePort() });
  await dev(root);
  assert.ok(await serves(port));
  const newPort = await freePort();
  assert.ok(
    await rewriteUntil(
      root,
      { "rsbuild.config.mjs": rsbuildConfig(newPort) },
      async () => await serves(newPort),
    ),
    "no dev server on the new port",
  );
  assert.ok(!(await serves(port)));
});

test("a value of .env reaches rsbuild.config.ts, as under the CLI of Rsbuild", async () => {
  const root = writeFiles(temporaryFolder("page"), {
    ".env": "SC_APP_TEST_PAGE_ENV=from-env\n",
    "rsbuild.config.mjs": `export default {
  logLevel: "warn",
  source: { define: { FROM_ENV: JSON.stringify(process.env.SC_APP_TEST_PAGE_ENV ?? "missing") } },
};
`,
    "src/index.js": "console.log(FROM_ENV);\n",
  });
  onTestFinished(() => {
    Reflect.deleteProperty(process.env, "SC_APP_TEST_PAGE_ENV");
  });
  await buildPage(root);
  assert.match(builtScripts(root), /from-env/u);
});

test("a plugin without rsbuild.config.ts stops the command, instead of a page on the defaults of Rsbuild", async () => {
  const root = writeFiles(temporaryFolder("page"), { "src/index.js": "" });
  await assert.rejects(buildPage(root));
});
