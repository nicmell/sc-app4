import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPlugin } from "../src/build.ts";

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A plugin with its rsbuild.config.mjs and a page, whose bridge listens on `wsPort`. */
function pluginRoot(wsPort: number): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-build-"));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "package.json"), `{ "name": "a", "private": true, "type": "module" }\n`);
  writeFileSync(
    path.join(root, "plugin.config.ts"),
    `export default { id: "a", contributions: [], bridge: { sclang: "127.0.0.1:57999", wsPort: ${wsPort} } };\n`,
  );
  writeFileSync(path.join(root, "rsbuild.config.mjs"), `export default { source: { entry: { index: "./src/index.js" } } };\n`);
  writeFileSync(path.join(root, "src/index.js"), `document.body.textContent = "the page";\n`);
  return root;
}

test("build gives the page in dist/frontend, and a server that serves it next to the bridge, from any folder", async () => {
  const wsPort = await freePort();
  const root = pluginRoot(wsPort);
  const built = await buildPlugin(root);
  assert.deepEqual(built, { frontend: path.join(root, "dist/frontend"), server: path.join(root, "dist/server/index.mjs") });
  assert.ok(existsSync(path.join(root, "dist/frontend/index.html")));

  const copy = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-bridge-built-"));
  cpSync(path.join(root, "dist"), copy, { recursive: true });
  const server = spawn(process.execPath, [path.join(copy, "server/index.mjs")], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    let output = "";
    server.stdout.setEncoding("utf8");
    await new Promise<void>((resolve, reject) => {
      server.stdout.on("data", (chunk: string) => {
        output += chunk;
        if (output.includes("\n")) resolve();
      });
      server.once("exit", (code) => reject(new Error(`the server exited with ${code}: ${output}`)));
    });
    assert.equal(output, `a: http://127.0.0.1:${wsPort}/, with the bridge to sclang at UDP 127.0.0.1:57999\n`);
    const response = await fetch(`http://127.0.0.1:${wsPort}/`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<script/);
    const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/`);
    await once(ws, "open");
    ws.close();
  } finally {
    server.kill("SIGTERM");
  }
  const [code] = await once(server, "exit");
  assert.equal(code, 0);
});

test("build --frontend-only gives only the page, and removes the server of a build before", async () => {
  const root = pluginRoot(await freePort());
  await buildPlugin(root);
  assert.ok(existsSync(path.join(root, "dist/server/index.mjs")));
  assert.deepEqual(await buildPlugin(root, { server: false }), { frontend: path.join(root, "dist/frontend") });
  assert.ok(existsSync(path.join(root, "dist/frontend/index.html")));
  assert.ok(!existsSync(path.join(root, "dist/server")));
});

test("build reads the .env files of production, as rsbuild build does", async () => {
  // An earlier build of this process set NODE_ENV.
  delete process.env.NODE_ENV;
  const root = pluginRoot(await freePort());
  writeFileSync(path.join(root, ".env.production"), "PUBLIC_MODE_OF_ENV=from-env-production\n");
  writeFileSync(path.join(root, "src/index.js"), "document.body.textContent = import.meta.env.PUBLIC_MODE_OF_ENV;\n");
  await buildPlugin(root, { server: false });
  const scripts = path.join(root, "dist/frontend/static/js");
  const code = readdirSync(scripts).map((name) => readFileSync(path.join(scripts, name), "utf8")).join("\n");
  assert.ok(code.includes("from-env-production"));
});
