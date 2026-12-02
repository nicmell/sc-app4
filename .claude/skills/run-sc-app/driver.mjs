#!/usr/bin/env node
// Drives the sc-app frontend in headless Chrome over the DevTools protocol, with a fake Tauri backend.
// Run from the repo root:
//   node .claude/skills/run-sc-app/driver.mjs smoke [--out DIR]          built-in checks, exit 1 on failure
//   node .claude/skills/run-sc-app/driver.mjs repl  [--out DIR] < cmds   one command per line, see HELP
// Starts Vite on $SC_APP_PORT (default 1420) if nothing listens there, and stops it at the end.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PORT = process.env.SC_APP_PORT ?? "1420";
const URL = `http://localhost:${PORT}/`;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const mode = process.argv[2];
const outFlag = process.argv.indexOf("--out");
const OUT = resolve(outFlag > 0 ? process.argv[outFlag + 1] : join(tmpdir(), "sc-app-run"));

const HELP = `commands (one per line, # starts a comment):
  lines                        print the editor lines
  click-line TEXT              click at the start of the line whose text is TEXT
  shift-click-line-end TEXT    extend the selection to the end of that line
  key COMBO                    e.g. Meta+Enter, Meta+Period, Shift+End, Home, Enter, Escape
  type TEXT                    insert TEXT at the cursor
  emit JSON                    deliver a SclangEvent, e.g. {"type":"post","text":"-> 3\\n"}
  calls                        print the commands the page invoked (attach, eval_code, stop_main)
  text SELECTOR                print textContent, e.g. text .status   or   text .post
  eval JS                      print the value of a JS expression in the page
  shot FILE                    screenshot, relative to the --out directory
  errors                       print console errors and exceptions so far
  sleep MS`;

// Fake __TAURI_INTERNALS__: records invoke calls and answers attach like Hub::attach (backlog, then status).
const FAKE_BACKEND = `(() => {
  const callbacks = new Map();
  let nextId = 1;
  const calls = [];
  const channels = [];
  const deliver = (channel, message) => channel.callback({ message, index: channel.index++ });
  window.__test = { calls, send: (message) => deliver(channels[channels.length - 1], message) };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    transformCallback(callback) { const id = nextId++; callbacks.set(id, callback); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    async invoke(cmd, args) {
      if (cmd === "attach") {
        const channel = { callback: callbacks.get(args.onEvent.id), index: 0 };
        channels.push(channel);
        calls.push({ cmd });
        setTimeout(() => {
          deliver(channel, { type: "post", text: "BACKLOG compiling class library...\\n" });
          deliver(channel, { type: "status", status: { state: "ready", langPort: 57120, version: "3.14.1" } });
        }, 0);
        return null;
      }
      calls.push({ cmd, args });
      if (cmd === "eval_code" || cmd === "stop_main") return null;
      if (cmd === "rpc" && args.method === "lsp.available") return false;
      throw new Error("unknown command " + cmd);
    },
  };
})();`;

const KEYS = {
  Enter: [13, "\r"], Period: [190, "."], Home: [36], End: [35], Escape: [27], Tab: [9], Backspace: [8],
  ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40],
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

async function startVite() {
  if (await fetch(URL).then(() => true, () => false)) return null;
  const vite = spawn(join(ROOT, "node_modules/.bin/vite"), ["--port", PORT], { cwd: ROOT, stdio: "ignore" });
  if (!(await waitFor(() => fetch(URL).then(() => true, () => false), 30000, 200))) throw new Error("vite did not start");
  return vite;
}

async function openPage() {
  mkdirSync(OUT, { recursive: true });
  const profile = join(OUT, "chrome-profile");
  rmSync(profile, { recursive: true, force: true });
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--window-size=1100,750", "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });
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
  await send("Page.addScriptToEvaluateOnNewDocument", { source: FAKE_BACKEND });
  await send("Page.navigate", { url: URL });
  // Monaco first renders only line 1 and the rest after its first layout: wait until the count holds.
  const count = () => evaluate("document.querySelectorAll('.monaco-editor .view-lines .view-line').length");
  let last = -1;
  const ready = await waitFor(async () => {
    const now = await count();
    const stable = now > 0 && now === last;
    last = now;
    return stable;
  }, 60000, 300);
  if (!ready) throw new Error("the editor did not render");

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
    async shiftClickLineEnd(text) {
      const r = await page.lineRect(text);
      await page.click(r.left + 600, r.top + r.height / 2, MODIFIERS.Shift);
    },
    // React renders the resulting state update in a later task, so wait before the next read.
    emit: (event) => evaluate(`(async () => {
      window.__test.send(${JSON.stringify(event)});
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
  const lastCall = async () => (await page.calls()).at(-1);
  const flash = () => page.evaluate("document.querySelectorAll('.eval-flash').length");
  const lineTexts = async () => JSON.stringify((await page.lines()).map((l) => l.text));

  check("status bar shows ready", !!(await waitFor(async () => (await page.text(".status")) === "sclang 3.14.1 · UDP 57120", 5000)));
  const attaches = (await page.calls()).filter((c) => c.cmd === "attach").length;
  const backlog = (await page.text(".post")).split("BACKLOG").length - 1;
  check("StrictMode: backlog shown once", backlog === 1, `${attaches} attach calls`);

  const before = await lineTexts();
  await page.clickLine("1 + 2");
  await page.key("Meta+Enter");
  const flashed = await waitFor(async () => (await flash()) > 0, 150, 10);
  check("Cmd+Enter evaluates the cursor line", (await lastCall())?.args?.code === "1 + 2", JSON.stringify(await lastCall()));
  check("evaluated line flashes", !!flashed);
  await sleep(350);
  check("flash clears", (await flash()) === 0);
  const after = await lineTexts();
  check("Cmd+Enter inserts no line", after === before, after === before ? "" : `${before} -> ${after}`);

  await page.clickLine('"Ciao da sclang".postln;');
  await page.key("Shift+End");
  await page.key("Meta+Enter");
  check("Cmd+Enter evaluates the selection", (await lastCall())?.args?.code === '"Ciao da sclang".postln;');

  await page.clickLine("(");
  await page.shiftClickLineEnd(")");
  await page.key("Meta+Enter");
  check("Cmd+Enter evaluates a block", (await lastCall())?.args?.code === "(\nvar a = 1;\na + 1\n)", JSON.stringify(await lastCall()));

  await page.clickLine("var a = 1;");
  await page.key("Meta+Enter");
  check("Cmd+Enter inside a region evaluates the region", (await lastCall())?.args?.code === "(\nvar a = 1;\na + 1\n)", JSON.stringify(await lastCall()));

  await page.key("Meta+Period");
  await sleep(400);
  check("Cmd+. calls stop_main", (await lastCall())?.cmd === "stop_main");
  const popups = await page.evaluate(`[...document.querySelectorAll('.monaco-editor-overlaymessage, .action-widget, .context-view')]
    .filter((el) => el.offsetParent !== null && el.textContent.trim() !== '').map((el) => el.textContent.trim()).join(' | ')`);
  check("Cmd+. opens no Quick Fix", popups === "", popups);

  await page.clickLine(")");
  await page.key("End");
  for (const text of ["// commento", "~notes = \\sym;", "SinOsc.ar(440);"]) {
    await page.key("Enter");
    await page.type(text);
  }
  await sleep(300);
  const colors = await page.evaluate(`(() => {
    const spans = [...document.querySelectorAll('.monaco-editor .view-lines .view-line span span')];
    const color = (t) => { const s = spans.find((s) => s.textContent.replace(/\\u00a0/g, ' ').trim() === t); return s ? getComputedStyle(s).color : 'missing'; };
    return { keyword: color('var'), class: color('SinOsc'), envVar: color('~notes'), symbol: color('\\\\sym'), string: color('"Ciao da sclang"'), comment: color('// commento') };
  })()`);
  check("six token kinds, six colors", new Set(Object.values(colors)).size === 6 && !Object.values(colors).includes("missing"), JSON.stringify(colors));

  await page.emit({ type: "status", status: { state: "exited", code: 0 } });
  await sleep(50);
  check("status bar shows exit", (await page.text(".status")) === "sclang terminato (codice 0)");
  await page.emit({ type: "status", status: { state: "failed", message: "impossibile avviare /x/sclang" } });
  await sleep(50);
  check("status bar shows failure", (await page.text(".status")) === "errore: impossibile avviare /x/sclang");

  await page.emit({ type: "post", text: Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n") + "\n" });
  await sleep(100);
  const atBottom = () => page.evaluate("(() => { const p = document.querySelector('.post'); return p.scrollHeight - p.scrollTop - p.clientHeight < 4; })()");
  check("post window follows new output", await atBottom());
  const post = await page.evaluate("document.querySelector('.post').getBoundingClientRect().toJSON()");
  // A real wheel event: assigning scrollTop from a script fires no 'scroll' event in headless Chrome.
  await page.wheel(post.left + 50, post.top + 30, -100000);
  await sleep(300);
  await page.emit({ type: "post", text: "more\n" });
  await sleep(100);
  check("post window stays put when scrolled up", (await page.evaluate("document.querySelector('.post').scrollTop")) === 0);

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
let vite, page, ok = false;
try {
  vite = await startVite();
  page = await openPage();
  if (mode === "smoke") ok = await smoke(page);
  else { await repl(page); ok = true; }
} catch (error) {
  console.log(`error: ${error.stack}`);
} finally {
  page?.close();
  vite?.kill();
}
process.exit(ok ? 0 : 1);
