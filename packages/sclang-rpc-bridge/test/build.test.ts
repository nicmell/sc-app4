import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { buildPlugin } from "../src/build.ts";
import { fakeSclang, freePort, tempDir, writeFiles } from "./helpers.ts";

/** A plugin with its rsbuild.config.mjs and a page, whose bridge listens on `port`, and its channel of the language server on `lspPort`. */
function pluginRoot(t: TestContext, port: number, lspPort: number): string {
  return writeFiles(tempDir(t, "build"), {
    "package.json": `{ "name": "a", "private": true, "type": "module" }\n`,
    "plugin.config.ts": `export default { id: "a", widgets: [], bridge: { sclang: "127.0.0.1:57999", port: ${port}, lsp: { port: ${lspPort} } } };\n`,
    "rsbuild.config.mjs": `export default { source: { entry: { index: "./src/index.js" } } };\n`,
    "src/index.js": `document.body.textContent = "the page";\n`,
  });
}

test("build gives the page in dist/frontend, and a server that serves it next to the bridge, from any folder", async (t) => {
  const port = await freePort();
  const root = pluginRoot(t, port, await freePort());
  const built = await buildPlugin(root);
  assert.deepEqual(built, { frontend: path.join(root, "dist/frontend"), server: path.join(root, "dist/server/index.mjs") });
  assert.ok(existsSync(path.join(root, "dist/frontend/index.html")));

  const copy = tempDir(t, "built");
  cpSync(path.join(root, "dist"), copy, { recursive: true });
  // The page that connects starts sclang: SCLANG, which the server reads at its start.
  const env = { ...process.env, SCLANG: fakeSclang(t, "exec cat > /dev/null") };
  const server = spawn(process.execPath, [path.join(copy, "server/index.mjs")], { env, stdio: ["ignore", "pipe", "inherit"] });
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
    assert.equal(output, `a: http://127.0.0.1:${port}/, with the bridge to sclang at UDP 127.0.0.1:57999\n`);
    const response = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<script/);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    await once(ws, "open");
    ws.close();
  } finally {
    server.kill("SIGTERM");
  }
  const [code] = await once(server, "exit");
  assert.equal(code, 0);
});

test("build --frontend-only gives only the page, and removes the server and the addon of a build before", async (t) => {
  const root = pluginRoot(t, await freePort(), await freePort());
  await buildPlugin(root);
  assert.ok(existsSync(path.join(root, "dist/server/index.mjs")));
  assert.ok(existsSync(path.join(root, "dist/native/sclang-bridge.node")));
  assert.deepEqual(await buildPlugin(root, { server: false }), { frontend: path.join(root, "dist/frontend") });
  assert.ok(existsSync(path.join(root, "dist/frontend/index.html")));
  assert.ok(!existsSync(path.join(root, "dist/server")));
  assert.ok(!existsSync(path.join(root, "dist/native")));
});

test("build reads the .env files of production, as rsbuild build does", async (t) => {
  // An earlier build of this process set NODE_ENV.
  delete process.env.NODE_ENV;
  const root = writeFiles(pluginRoot(t, await freePort(), await freePort()), {
    ".env.production": "PUBLIC_MODE_OF_ENV=from-env-production\n",
    "src/index.js": "document.body.textContent = import.meta.env.PUBLIC_MODE_OF_ENV;\n",
  });
  await buildPlugin(root, { server: false });
  const scripts = path.join(root, "dist/frontend/static/js");
  const code = readdirSync(scripts).map((name) => readFileSync(path.join(scripts, name), "utf8")).join("\n");
  assert.ok(code.includes("from-env-production"));
});
