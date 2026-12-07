#!/usr/bin/env node
// Drives the sc-app editor in headless Chrome over the DevTools protocol, with a fake WebSocket to the bridge.
// Run from the repo root:
//   node .claude/skills/run-sc-app/driver.mjs smoke [--out DIR]          built-in checks, exit 1 on failure
//   node .claude/skills/run-sc-app/driver.mjs repl  [--out DIR] [--real] < cmds   one command per line, see HELP
// --real skips the fake WebSocket: the page of the app connects to the bridge at ws://127.0.0.1:$SC_APP_RPC_PORT (default 57131),
// whose channel of the language server listens at $SC_APP_LSP_PORT (default 57132).
// Starts the Rsbuild dev server of the app on $SC_APP_PORT (default 1420) if nothing listens there, and stops it at the end.
// SC_APP_PLUGINS_DIR, a plugins folder, is served over HTTP with the list of its plugins, as the Tauri app serves it.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PORT = process.env.SC_APP_PORT ?? "1420";
const URL = `http://localhost:${PORT}/`;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const mode = process.argv[2];
const outFlag = process.argv.indexOf("--out");
const OUT = resolve(outFlag > 0 ? process.argv[outFlag + 1] : join(tmpdir(), "sc-app-run"));
const REAL = process.argv.includes("--real");
const PLUGINS_DIR = process.env.SC_APP_PLUGINS_DIR ? resolve(process.env.SC_APP_PLUGINS_DIR) : undefined;
const RPC_PORT = process.env.SC_APP_RPC_PORT ?? "57131";
const LSP_PORT = Number(process.env.SC_APP_LSP_PORT ?? "57132");

const HELP = `commands (one per line, # starts a comment):
  lines                        print the editor lines
  click-line TEXT              click at the start of the line whose text is TEXT
  shift-click-line-end TEXT    extend the selection to the end of that line
  key COMBO                    e.g. Meta+Enter, Meta+Period, Shift+End, Home, ArrowRight, Escape
  type TEXT                    insert TEXT at the cursor
  emit JSON                    deliver a message of sclang, e.g. {"jsonrpc":"2.0","method":"changed","params":{}}
  unreachable                  deliver the notification of the bridge when nothing listens at the port of sclang
  close CODE                   close the WebSocket like the bridge, e.g. close 4002 when another client takes it
  calls                        print the requests the page sent: method and params
  text SELECTOR                print textContent, e.g. text .status   or   text .output
  eval JS                      print the value of a JS expression in the page
  shot FILE                    screenshot, relative to the --out directory
  errors                       print console errors and exceptions so far
  sleep MS`;

const UNREACHABLE = { jsonrpc: "2.0", method: "unreachable", params: { message: "no sclang listens at 127.0.0.1:57120" } };

// A fake WebSocket to the bridge: it decodes the OSC messages of the page, records the calls, and plays the bridge and its
// sclang. Each new WebSocket gets the ring of the output, then /start with the pid of the fake sclang. A /stdio gets a
// chunk of output, a request gets the answer of the quark in /rpc, /stop stops the fake sclang, and /start then starts
// one with a new pid. The fake adds the lines of the start and the stop to the ring, as the bridge does.
const fakeSclang = () => `(() => {
  const calls = [];
  const sockets = [];
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  // A message of the page: an OSC message with a blob, as /rpc with the JSON of a request or /stdio, or an order without
  // arguments, as /start and /stop.
  const decode = (bytes) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    const string = () => { const end = bytes.indexOf(0, at); const text = decoder.decode(bytes.subarray(at, end)); at = (end + 4) & ~3; return text; };
    const address = string();
    if (string() !== ",b") return { address };
    const size = view.getUint32(at);
    return { address, blob: bytes.subarray(at + 4, at + 4 + size) };
  };
  // A message of the bridge: the OSC message address with its argument, a blob of the UTF-8 of a string, an int32 of a
  // number, or the OSC string of { string }.
  const encode = (address, arg) => {
    const string = (value) => { const bytes = encoder.encode(value); const padded = new Uint8Array((bytes.length + 4) & ~3); padded.set(bytes); return padded; };
    let tag, body;
    if (typeof arg === "number") {
      tag = ",i";
      body = new Uint8Array(4);
      new DataView(body.buffer).setInt32(0, arg);
    } else if (typeof arg === "object") {
      tag = ",s";
      body = string(arg.string);
    } else {
      tag = ",b";
      const bytes = encoder.encode(arg);
      body = new Uint8Array(4 + ((bytes.length + 3) & ~3));
      new DataView(body.buffer).setUint32(0, bytes.length);
      body.set(bytes, 4);
    }
    const parts = [string(address), string(tag), body];
    const message = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    parts.reduce((at, part) => (message.set(part, at), at + part.length), 0);
    return message;
  };
  // The fake sclang: its pid, and whether it runs.
  let pid = 1;
  let running = true;
  const lines = Array.from({ length: 300 }, (_, i) => "line " + i).join("\\n");
  const answer = ({ method, params }) => {
    if (method === "hello") return { result: { protocol: 7, version: "3.14.1", ide: "rpc", langPort: 57120, pid, transport: "udp", methods: [], apis: [] } };
    if (method === "lsp.available") return { result: false };
    if (method === "subscribe") return { result: { subscription: "1", ref: { class: "Nil", string: "nil", value: null, expandable: false } } };
    if (method !== "eval") return { result: null };
    if (params.code === "nil.foo") return { error: { code: -32000, message: "ERROR: Message 'foo' not understood.", data: { class: "DoesNotUnderstandError" } } };
    if (params.code === "lines") return { result: { ref: { class: "String", string: lines, expandable: false }, changed: [] } };
    return { result: { ref: { class: "Integer", string: "3", value: 3, expandable: false }, changed: [] } };
  };
  // The output of the fake sclang, which each new WebSocket gets again, as the ring of the bridge.
  const ring = [
    { stream: "out", seq: 0, text: "compiling class library...\\n" },
    { stream: "out", seq: 1, text: "*** Welcome to SuperCollider 3.14.1. *** For help type cmd-d.\\n" },
  ];
  const note = (text) => {
    const chunk = { stream: "out", seq: ring.length, text };
    ring.push(chunk);
    return chunk;
  };
  const posted = (code) => code === "nil.foo" ? "ERROR: Message 'foo' not understood.\\n" : code === "lines" ? lines + "\\n" : "-> 3\\n";
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      sockets.push(this);
      setTimeout(() => {
        this.readyState = 1;
        this.onopen?.({});
        this.stdio(ring);
        this.start();
      }, 0);
    }
    send(bytes) {
      const { address, blob } = decode(bytes);
      if (address === "/stop") {
        calls.push({ method: address });
        if (!running) return;
        running = false;
        this.stdio([note("sclang stopped: exited with code 0\\n")]);
        this.deliver("/stop", { string: "exited with code 0" });
        return;
      }
      if (address === "/start") {
        calls.push({ method: address });
        this.start();
        return;
      }
      if (address === "/stdio") {
        const text = decoder.decode(blob);
        calls.push({ method: address, params: { text } });
        // An escape evaluates silently.
        if (text.endsWith("\\x1b")) return;
        const chunk = { stream: "out", seq: ring.length, text: posted(text.replace(/\\f$/, "")) };
        ring.push(chunk);
        this.stdio([chunk]);
        return;
      }
      const message = JSON.parse(decoder.decode(blob));
      calls.push({ method: message.method, params: message.params });
      if (message.id !== undefined) this.receive({ jsonrpc: "2.0", id: message.id, ...answer(message) });
    }
    // Delivers a message of sclang, in /rpc.
    receive(message) {
      this.deliver("/rpc", JSON.stringify(message) + "\\n");
    }
    // Starts the fake sclang unless it runs, and sends its pid, as the bridge does at each open and each /start.
    start() {
      if (!running) {
        running = true;
        pid += 1;
        this.stdio([note("sclang started, pid " + pid + "\\n")]);
      }
      this.deliver("/start", pid);
    }
    // Delivers chunks of the output of sclang, in /stdio, from the one ring of the fake bridge.
    stdio(chunks) {
      this.deliver("/stdio", chunks.map((chunk) => JSON.stringify({ ring: 1, ...chunk }) + "\\n").join(""));
    }
    deliver(address, arg) {
      const data = encode(address, arg).buffer;
      setTimeout(() => this.onmessage?.({ data }), 0);
    }
    close(code = 1000, reason = "") {
      if (this.readyState === 3) return;
      this.readyState = 3;
      setTimeout(() => this.onclose?.({ code, reason }), 0);
    }
  }
  // Only the bridge is fake: the WebSocket of the dev server stays real.
  const RealWebSocket = window.WebSocket;
  window.WebSocket = Object.assign(function (url, protocols) {
    return String(url).startsWith("ws://fake") ? new FakeWebSocket(url) : new RealWebSocket(url, protocols);
  }, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3, prototype: RealWebSocket.prototype });
  window.__SCLANG_RPC__ = { url: "ws://fake" };
  window.__test = { calls, sockets, current: () => sockets.filter((socket) => socket.readyState === 1).at(-1) };
})();`;

const KEYS = {
  Enter: [13, "\r"], Period: [190, "."], Home: [36], End: [35], Escape: [27], Tab: [9], Backspace: [8],
  ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40], F12: [123],
};
const MODIFIERS = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 10000, step = 50) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    if (Date.now() > end) return null;
    await sleep(step);
  }
}

async function startDevServer() {
  if (await fetch(URL).then(() => true, () => false)) return null;
  const server = spawn(join(ROOT, "node_modules/.bin/rsbuild"), ["dev", "--port", PORT], { cwd: ROOT, stdio: "ignore" });
  if (!(await waitFor(() => fetch(URL).then(() => true, () => false), 30000, 200))) throw new Error("the dev server did not start");
  return server;
}

/**
 * Serves the plugins folder `dir` over HTTP with CORS, as the server of the app does: the list of its plugins at
 * /plugins/, made once here, and their files under it.
 */
async function servePlugins(dir) {
  const types = { ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".css": "text/css; charset=utf-8" };
  let catalog = [];
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new globalThis.URL(request.url, "http://localhost").pathname);
    if (pathname === "/plugins/") {
      response.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      response.end(JSON.stringify(catalog));
      return;
    }
    const file = join(dir, pathname.replace(/^\/plugins\//, "/"));
    const found = pathname.startsWith("/plugins/") && file.startsWith(dir + sep) && existsSync(file) && statSync(file).isFile();
    response.writeHead(found ? 200 : 404, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Access-Control-Allow-Origin": "*" });
    response.end(found ? readFileSync(file) : undefined);
  });
  await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
  const url = `http://127.0.0.1:${server.address().port}/plugins/`;
  catalog = readdirSync(dir).filter((id) => existsSync(join(dir, id, "manifest.json"))).sort().map((id) => ({ id, url: `${url}${id}/` }));
  return { server, url, catalog };
}

/** The plugins folder of SC_APP_PLUGINS_DIR, while the driver serves it. */
let plugins;

async function openPage() {
  mkdirSync(OUT, { recursive: true });
  const profile = join(OUT, "chrome-profile");
  rmSync(profile, { recursive: true, force: true });
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--window-size=1100,750", "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });
  try {
    return await connectPage(chrome, profile);
  } catch (error) {
    // A page left open keeps its connection loop and takes the bridge from the next run.
    chrome.kill();
    throw error;
  }
}

async function connectPage(chrome, profile) {
  const portFile = join(profile, "DevToolsActivePort");
  await waitFor(() => existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n"), 20000);
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));

  let seq = 0;
  const pending = new Map();
  const problems = [];
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      problems.push("exception: " + JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
    } else if (msg.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(msg.params.type)) {
      problems.push(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
    } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error" && !msg.params.entry.url?.endsWith("/favicon.ico")) {
      problems.push(`log: ${msg.params.entry.text.slice(0, 300)} ${msg.params.entry.url ?? ""}`);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  const bridge = `window.__SCLANG_RPC__ = { url: "ws://127.0.0.1:${RPC_PORT}", lspPort: ${LSP_PORT} };`;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: REAL ? bridge : fakeSclang() });
  if (plugins) await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__SC_APP_PLUGINS_URL__ = ${JSON.stringify(plugins.url)};` });
  await send("Page.navigate", { url: URL });
  // Monaco first renders only line 1 and the rest after its first layout: wait until the count holds.
  const count = () => evaluate("document.querySelectorAll('.monaco-editor .view-lines .view-line').length");
  let last = -1;
  // The page of a plugin alone has a status line and no editor.
  const pluginPage = () => evaluate("!document.querySelector('.code-editor') && !!document.querySelector('[role=status]')");
  const ready = await waitFor(async () => {
    if (await pluginPage()) return true;
    const now = await count();
    const stable = now > 0 && now === last;
    last = now;
    return stable;
  }, 60000, 300);
  if (!ready) throw new Error(`the page did not render:\n${problems.join("\n")}`);

  const page = {
    problems,
    evaluate,
    close: () => { ws.close(); chrome.kill(); },
    async key(combo) {
      const parts = combo.split("+");
      const name = parts.pop();
      const modifiers = parts.reduce((m, p) => m | (MODIFIERS[p] ?? 0), 0);
      const [code, text] = KEYS[name] ?? [name.toUpperCase().charCodeAt(0), name];
      const base = { key: name === "Period" ? "." : name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
      // Monaco uses EditContext in Chrome: a plain Enter only inserts a line when the keyDown carries its text.
      const down = modifiers === 0 && text ? { type: "keyDown", text, unmodifiedText: text } : { type: "rawKeyDown" };
      await send("Input.dispatchKeyEvent", { ...down, ...base });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    },
    async click(x, y, modifiers = 0) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1, modifiers });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1, modifiers });
    },
    wheel: (x, y, deltaY) => send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY }),
    type: (text) => send("Input.insertText", { text }),
    lines: () => evaluate(`[...document.querySelectorAll('.monaco-editor .view-lines .view-line')]
      .map((el) => ({ text: el.textContent.replace(/\\u00a0/g, ' '), rect: el.getBoundingClientRect().toJSON() }))
      .sort((a, b) => a.rect.top - b.rect.top)`),
    async lineRect(text) {
      const rect = await waitFor(async () => (await page.lines()).find((l) => l.text === text)?.rect, 3000);
      if (!rect) throw new Error(`no editor line with text ${JSON.stringify(text)}: ${JSON.stringify((await page.lines()).map((l) => l.text))}`);
      return rect;
    },
    async clickLine(text) {
      const r = await page.lineRect(text);
      await page.click(r.left + 1, r.top + r.height / 2);
      await page.key("Home");
    },
    // Shift-clicks past the end of the line, just inside the right edge of the editor.
    async shiftClickLineEnd(text) {
      const r = await page.lineRect(text);
      const right = await evaluate("document.querySelector('.code-editor').getBoundingClientRect().right");
      await page.click(right - 30, r.top + r.height / 2, MODIFIERS.Shift);
    },
    // React renders the resulting state update in a later task, so wait before the next read.
    emit: (message) => evaluate(`(async () => {
      window.__test.current()?.receive(${JSON.stringify(message)});
      await new Promise((r) => setTimeout(r, 50));
    })()`),
    closeSocket: (code) => evaluate(`(async () => {
      window.__test.current()?.close(${Number(code)});
      await new Promise((r) => setTimeout(r, 50));
    })()`),
    calls: () => evaluate("JSON.parse(JSON.stringify(window.__test.calls))"),
    text: (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`),
    async shot(file) {
      const shot = await send("Page.captureScreenshot", { format: "png" });
      const path = resolve(OUT, file);
      writeFileSync(path, Buffer.from(shot.data, "base64"));
      return path;
    },
  };
  return page;
}

async function repl(page) {
  for await (const raw of createInterface({ input: process.stdin })) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [cmd] = line.split(" ", 1);
    const arg = line.slice(cmd.length).trim();
    console.log(`> ${line}`);
    const handler = {
      lines: async () => (await page.lines()).map((l) => l.text),
      "click-line": () => page.clickLine(arg),
      "shift-click-line-end": () => page.shiftClickLineEnd(arg),
      key: () => page.key(arg),
      type: () => page.type(arg),
      emit: () => page.emit(JSON.parse(arg)),
      close: () => page.closeSocket(arg),
      unreachable: () => page.emit(UNREACHABLE),
      calls: () => page.calls(),
      text: () => page.text(arg),
      eval: () => page.evaluate(arg),
      shot: () => page.shot(arg),
      errors: () => page.problems,
      sleep: () => sleep(Number(arg)),
      help: () => HELP,
    }[cmd];
    if (!handler) {
      console.log(`unknown command ${cmd}\n${HELP}`);
      continue;
    }
    try {
      const out = await handler();
      if (out !== undefined) console.log(typeof out === "string" ? out : JSON.stringify(out));
    } catch (error) {
      console.log(`error: ${error.message}`);
    }
  }
}

async function smoke(page) {
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push(ok);
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
  };
  // With a plugin in the page, its subscribe and perform calls come between those of the editor. The editor writes to
  // stdin, the code with a form feed and Cmd+. with an escape, while the mains of the plugins call eval.
  const lastCall = async () => (await page.calls()).filter((call) => call.method === "/stdio").at(-1);
  const codeOf = (call) => call?.params?.text?.replace(/\f$/, "");
  // The evaluations of the mains of the plugins: only they call eval, as the editor writes to stdin.
  const mains = async () => (await page.calls()).filter((call) => call.method === "eval").length;
  const flash = () => page.evaluate("document.querySelectorAll('.eval-flash').length");
  const lineTexts = async () => JSON.stringify((await page.lines()).map((l) => l.text));

  const output = () => page.text(".output");
  check("status bar shows ready", !!(await waitFor(async () => (await page.text(".status")) === "sclang 3.14.1 · UDP 57120", 5000)));
  check("StrictMode: one WebSocket", (await page.evaluate("window.__test.sockets.length")) === 1);
  const banner = "*** Welcome to SuperCollider 3.14.1. ***";
  check("the output shows the ring of the bridge", !!(await waitFor(async () => (await output()).includes(banner), 2000)), await output());

  if (plugins) {
    const ids = plugins.catalog.map((entry) => entry.id);
    const drawn = () => page.evaluate("[...document.querySelectorAll('[data-plugin]')].filter((el) => el.querySelector('[class]')).length");
    check("the plugins of the catalog draw their components", !!(await waitFor(async () => (await drawn()) > 0, 10000)));
    const classes = await page.evaluate("[...document.querySelectorAll('[data-plugin] [class]')].flatMap((el) => [...el.classList])");
    const foreign = classes.filter((name) => !ids.some((id) => name.startsWith(`${id}__`)));
    check("the classes of the components carry the id of their plugin", classes.length > 0 && foreign.length === 0, foreign.join(" "));
  }

  const before = await lineTexts();
  await page.clickLine("1 + 2");
  await page.key("Meta+Enter");
  const flashed = await waitFor(async () => (await flash()) > 0, 150, 10);
  check("Cmd+Enter evaluates the cursor line", codeOf(await lastCall()) === "1 + 2", JSON.stringify(await lastCall()));
  check("Cmd+Enter writes the code and a form feed to stdin", (await lastCall())?.params?.text === "1 + 2\f");
  check("evaluated line flashes", !!flashed);
  await sleep(350);
  check("flash clears", (await flash()) === 0);
  const after = await lineTexts();
  check("Cmd+Enter inserts no line", after === before, after === before ? "" : `${before} -> ${after}`);
  check("the output shows the result", !!(await waitFor(async () => (await output()).includes("-> 3"), 2000)), await output());

  await page.clickLine('"Hello from sclang".postln;');
  await page.key("Shift+End");
  await page.key("Meta+Enter");
  check("Cmd+Enter evaluates the selection", codeOf(await lastCall()) === '"Hello from sclang".postln;');

  await page.clickLine("(");
  await page.shiftClickLineEnd(")");
  await page.key("Meta+Enter");
  check("Cmd+Enter evaluates a block", codeOf(await lastCall()) === "(\nvar a = 1;\na + 1\n)", JSON.stringify(await lastCall()));

  await page.clickLine("var a = 1;");
  await page.key("Meta+Enter");
  check("Cmd+Enter inside a region evaluates the region", codeOf(await lastCall()) === "(\nvar a = 1;\na + 1\n)", JSON.stringify(await lastCall()));

  await page.key("Meta+Period");
  await sleep(400);
  check("Cmd+. writes thisProcess.stop and an escape to stdin", (await lastCall())?.params?.text === "thisProcess.stop\x1b", JSON.stringify(await lastCall()));
  const popups = await page.evaluate(`[...document.querySelectorAll('.monaco-editor-overlaymessage, .action-widget, .context-view')]
    .filter((el) => el.offsetParent !== null && el.textContent.trim() !== '').map((el) => el.textContent.trim()).join(' | ')`);
  check("Cmd+. opens no Quick Fix", popups === "", popups);

  await page.clickLine(")");
  await page.key("End");
  for (const text of ["// comment", "~notes = \\sym;", "SinOsc.ar(440);", "nil.foo", "lines"]) {
    await page.key("Enter");
    await page.type(text);
  }
  await sleep(300);
  const colors = await page.evaluate(`(() => {
    const spans = [...document.querySelectorAll('.monaco-editor .view-lines .view-line span span')];
    const color = (t) => { const s = spans.find((s) => s.textContent.replace(/\\u00a0/g, ' ').trim() === t); return s ? getComputedStyle(s).color : 'missing'; };
    return { keyword: color('var'), class: color('SinOsc'), envVar: color('~notes'), symbol: color('\\\\sym'), string: color('"Hello from sclang"'), comment: color('// comment') };
  })()`);
  check("six token kinds, six colors", new Set(Object.values(colors)).size === 6 && !Object.values(colors).includes("missing"), JSON.stringify(colors));

  await page.clickLine("nil.foo");
  await page.key("Meta+Enter");
  check("the output shows an error", !!(await waitFor(async () => (await output()).includes("ERROR: Message 'foo' not understood."), 2000)), await output());

  await page.emit(UNREACHABLE);
  check("status bar shows a gone sclang", (await page.text(".status")) === "sclang is not connected");
  await page.clickLine("1 + 2");
  await page.key("Meta+Enter");
  check("an evaluation that succeeds makes sclang ready again", !!(await waitFor(async () => (await page.text(".status")) === "sclang 3.14.1 · UDP 57120", 3000)));

  await page.clickLine("lines");
  await page.key("Meta+Enter");
  await waitFor(async () => (await output()).includes("line 299"), 2000);
  await sleep(100);
  const atBottom = () => page.evaluate("(() => { const p = document.querySelector('.output'); return p.scrollHeight - p.scrollTop - p.clientHeight < 4; })()");
  check("the output follows new text", await atBottom());
  const panel = await page.evaluate("document.querySelector('.output').getBoundingClientRect().toJSON()");
  // A real wheel event: assigning scrollTop from a script fires no 'scroll' event in headless Chrome.
  await page.wheel(panel.left + 50, panel.top + 30, -100000);
  await sleep(300);
  await page.key("Meta+Enter");
  await sleep(200);
  check("the output stays put when scrolled up", (await page.evaluate("document.querySelector('.output').scrollTop")) === 0);

  // The page opens a new WebSocket a second after the close, and the fake bridge sends it the ring again.
  await page.closeSocket(1006);
  const reconnected = await waitFor(async () => (await page.evaluate("window.__test.sockets.length")) === 2
    && (await page.text(".status")) === "sclang 3.14.1 · UDP 57120", 5000);
  await sleep(200);
  const banners = (await output()).split(banner).length - 1;
  check("after a reconnection, the ring of the bridge shows once", reconnected && banners === 1, `${banners} banners`);
  if (plugins) check("after a reconnection to the same sclang, the mains do not run again", (await mains()) === 1, `${await mains()} runs`);

  const button = () => page.text(".statusbar button");
  check("the status bar offers to stop sclang", (await button()) === "Stop sclang", await button());
  await page.evaluate("document.querySelector('.statusbar button').click()");
  const stopped = "sclang stopped: exited with code 0";
  check("the stop button stops sclang, and the status says why", !!(await waitFor(async () => (await page.text(".status")) === stopped, 3000)), await page.text(".status"));
  check("the output shows the line of the stop", (await output()).includes(stopped));
  check("the status bar then offers to start sclang", (await button()) === "Start sclang", await button());
  await page.evaluate("document.querySelector('.statusbar button').click()");
  check("the start button starts sclang again", !!(await waitFor(async () => (await page.text(".status")) === "sclang 3.14.1 · UDP 57120", 3000)), await page.text(".status"));
  if (plugins) check("the mains run again for the new sclang", !!(await waitFor(async () => (await mains()) === 2, 3000)), `${await mains()} runs`);

  console.log("screenshot:", await page.shot("frontend.png"));
  check("no console errors", page.problems.length === 0, page.problems.join("\n"));
  const failed = results.filter((ok) => !ok).length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  return failed === 0;
}

if (mode !== "smoke" && mode !== "repl") {
  console.log(`usage: driver.mjs smoke|repl [--out DIR]\n${HELP}`);
  process.exit(2);
}
let server, page, ok = false;
try {
  server = await startDevServer();
  if (PLUGINS_DIR) plugins = await servePlugins(PLUGINS_DIR);
  page = await openPage();
  if (mode === "smoke") ok = await smoke(page);
  else { await repl(page); ok = true; }
} catch (error) {
  console.log(`error: ${error.stack}`);
} finally {
  page?.close();
  server?.kill();
  plugins?.server.close();
}
process.exit(ok ? 0 : 1);
