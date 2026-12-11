// Drives the sc-app editor in headless Chrome over the DevTools protocol, with a fake WebSocket to the bridge.
// Run from the repo root:
//   node .claude/skills/run-sc-app/driver.ts smoke [--out DIR]          built-in checks, exit 1 on failure
//   node .claude/skills/run-sc-app/driver.ts repl  [--out DIR] [--real] < cmds   one command per line, see HELP
// --real skips the fake WebSocket: the page of the app connects to the bridge at ws://127.0.0.1:$SC_APP_WS_PORT (default 57131).
// Starts the Rsbuild dev server of the app on $SC_APP_PORT (default 1420) if nothing listens there, and stops it at the end.
// SC_APP_PLUGINS_DIR, a plugins folder, is served over HTTP with the list of its plugins, as the Tauri app serves it.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import type { ChildProcess } from "node:child_process";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const PORT = process.env["SC_APP_PORT"] ?? "1420";
const URL = `http://localhost:${PORT}/`;
const CHROME =
  process.env["CHROME"] ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const mode = process.argv[2];
const outFlag = process.argv.indexOf("--out");
const OUT = path.resolve(
  (outFlag > 0 ? process.argv[outFlag + 1] : undefined) ??
    path.join(tmpdir(), "sc-app-run"),
);
const REAL = process.argv.includes("--real");
const PLUGINS_SETTING = process.env["SC_APP_PLUGINS_DIR"];
const PLUGINS_DIR =
  PLUGINS_SETTING === undefined || PLUGINS_SETTING === ""
    ? undefined
    : path.resolve(PLUGINS_SETTING);
const WS_PORT = process.env["SC_APP_WS_PORT"] ?? "57131";
/** The ms that `drag` holds the button at its end, before the release. */
const DRAG_HOLD = 150;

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
  scheme light|dark            emulate prefers-color-scheme; scheme alone goes back to the system's
  wheel X Y DELTA [MODS]       turn the wheel at a point of the page, e.g. wheel 300 200 -100 Meta   or   Ctrl for a pinch
  drag X1 Y1 X2 Y2             press the left button at a point, move to another, hold it ${String(DRAG_HOLD)} ms, and release it
  errors                       print console errors and exceptions so far
  sleep MS`;

const UNREACHABLE = {
  jsonrpc: "2.0",
  method: "unreachable",
  params: { message: "no sclang listens at 127.0.0.1:57120" },
};

// A fake WebSocket to the bridge: it decodes the request frames, records the calls and answers like the quark. After
// the notification unreachable, sclang answers nothing until an eval, as when it starts again.
const FAKE_SCLANG = `(() => {
  const calls = [];
  const sockets = [];
  let unreachable = false;
  const decoder = new TextDecoder();
  // A request: the OSC message /rpc ,b with the JSON as a blob.
  const decode = (bytes) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    const skipString = () => { at = (bytes.indexOf(0, at) + 4) & ~3; };
    skipString(); skipString();
    const size = view.getUint32(at);
    return JSON.parse(decoder.decode(bytes.subarray(at + 4, at + 4 + size)));
  };
  // A response or a notification: the OSC message /rpc ,s with the JSON as a string.
  const oscString = (text) => {
    const bytes = new TextEncoder().encode(text);
    const padded = new Uint8Array((bytes.length + 4) & ~3);
    padded.set(bytes);
    return padded;
  };
  const rpc = (message) => {
    const parts = [oscString("/rpc"), oscString(",s"), oscString(JSON.stringify(message))];
    const data = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let at = 0;
    for (const part of parts) {
      data.set(part, at);
      at += part.length;
    }
    return data.buffer;
  };
  const lines = Array.from({ length: 300 }, (_, i) => "line " + i).join("\\n");
  const answer = ({ method, params }) => {
    if (method === "hello") return { result: { protocol: 7, version: "3.14.1", ide: "rpc", langPort: 57120, pid: 1, transport: "udp", methods: [], apis: [] } };
    if (method === "lsp.available") return { result: false };
    if (method === "subscribe") return { result: { subscription: "1", ref: { class: "Nil", string: "nil", value: null, expandable: false } } };
    if (method !== "eval") return { result: null };
    if (params.code === "nil.foo") return { error: { code: -32000, message: "ERROR: Message 'foo' not understood.", data: { class: "DoesNotUnderstandError" } } };
    if (params.code === "lines") return { result: { ref: { class: "String", string: lines, expandable: false }, changed: [] } };
    return { result: { ref: { class: "Integer", string: "3", value: 3, expandable: false }, changed: [] } };
  };
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      sockets.push(this);
      setTimeout(() => { this.readyState = 1; this.onopen?.({}); }, 0);
    }
    send(bytes) {
      const message = decode(bytes);
      calls.push({ method: message.method, params: message.params });
      if (message.method === "eval") unreachable = false;
      if (message.id !== undefined && !unreachable) this.receive({ jsonrpc: "2.0", id: message.id, ...answer(message) });
    }
    receive(message) {
      if (message.method === "unreachable") unreachable = true;
      const data = rpc(message);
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

const KEYS = new Map<string, [code: number, text?: string]>([
  ["Enter", [13, "\r"]],
  ["Period", [190, "."]],
  ["Home", [36]],
  ["End", [35]],
  ["Escape", [27]],
  ["Tab", [9]],
  ["Backspace", [8]],
  ["ArrowLeft", [37]],
  ["ArrowUp", [38]],
  ["ArrowRight", [39]],
  ["ArrowDown", [40]],
  ["F12", [123]],
]);
const MODIFIERS = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 } as const;
const isModifier = (part: string): part is keyof typeof MODIFIERS =>
  part in MODIFIERS;

/** Whether `value` is an object whose keys can be read. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A line of the editor, as `page.lines()` gives it. */
interface Line {
  text: string;
  rect: { left: number; top: number; height: number };
}

function isLine(value: unknown): value is Line {
  return (
    isRecord(value) &&
    typeof value["text"] === "string" &&
    isRecord(value["rect"]) &&
    typeof value["rect"]["left"] === "number" &&
    typeof value["rect"]["top"] === "number" &&
    typeof value["rect"]["height"] === "number"
  );
}

/** A value of a probe of waitFor: false, null and undefined mean that it has none yet. */
type Probed<T> = T | false | null | undefined;

/** The first value of `probe` that is not false, null or undefined, tried every `step` ms, or null after `timeout`. */
async function waitFor<T>(
  probe: () => Probed<T> | Promise<Probed<T>>,
  timeout = 10000,
  step = 50,
): Promise<T | null> {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      const value = await probe();
      if (value !== false && value !== null && value !== undefined) {
        return value;
      }
    } catch {
      // A probe that throws has no value yet, as a page that still loads.
    }
    if (Date.now() > end) {
      return null;
    }
    await sleep(step);
  }
}

/** Whether a server answers at URL. */
async function serving(): Promise<boolean> {
  try {
    await fetch(URL);
    return true;
  } catch {
    return false;
  }
}

async function startDevServer(): Promise<ChildProcess | null> {
  if (await serving()) {
    return null;
  }
  const server = spawn(
    path.join(ROOT, "node_modules/.bin/rsbuild"),
    ["dev", "--port", PORT],
    { cwd: ROOT, stdio: "ignore" },
  );
  if ((await waitFor(serving, 30000, 200)) === null) {
    throw new Error("the dev server did not start");
  }
  return server;
}

/**
 * Serves the plugins folder `folder` over HTTP with CORS, as the server of the app does: the list of its plugins at
 * /plugins/, made once here, and their files under it.
 */
async function servePlugins(folder: string): Promise<{
  server: http.Server;
  url: string;
  catalog: { id: string; url: string }[];
}> {
  const types = new Map([
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json"],
    [".css", "text/css; charset=utf-8"],
  ]);
  let catalog: { id: string; url: string }[] = [];
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(
      new globalThis.URL(request.url ?? "/", "http://localhost").pathname,
    );
    if (pathname === "/plugins/") {
      response.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      });
      response.end(JSON.stringify(catalog));
      return;
    }
    const file = path.join(folder, pathname.replace(/^\/plugins\//u, "/"));
    const found =
      pathname.startsWith("/plugins/") &&
      file.startsWith(folder + path.sep) &&
      existsSync(file) &&
      statSync(file).isFile();
    response.writeHead(found ? 200 : 404, {
      "Content-Type":
        types.get(path.extname(file)) ?? "application/octet-stream",
      "Access-Control-Allow-Origin": "*",
    });
    response.end(found ? readFileSync(file) : undefined);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the server of the plugins has no port");
  }
  const url = `http://127.0.0.1:${address.port}/plugins/`;
  catalog = readdirSync(folder)
    .filter((id) => existsSync(path.join(folder, id, "mf-manifest.json")))
    .toSorted()
    .map((id) => ({ id, url: `${url}${id}/` }));
  return { server, url, catalog };
}

/** The plugins folder of SC_APP_PLUGINS_DIR, while the driver serves it. */
let plugins: Awaited<ReturnType<typeof servePlugins>> | undefined;

/** The page of the app in Chrome, as `connectPage` drives it. */
type Page = Awaited<ReturnType<typeof connectPage>>;

async function openPage(): Promise<Page> {
  mkdirSync(OUT, { recursive: true });
  const profile = path.join(OUT, "chrome-profile");
  rmSync(profile, { recursive: true, force: true });
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--window-size=1100,750",
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  try {
    return await connectPage(chrome, profile);
  } catch (error) {
    // A page left open keeps its connection loop and takes the bridge from the next run.
    chrome.kill();
    throw error;
  }
}

/** The text of a problem that the page reports over the DevTools protocol, or undefined for another message. */
function problemOf(method: unknown, params: Record<string, unknown>) {
  if (method === "Runtime.exceptionThrown") {
    return `exception: ${JSON.stringify(params["exceptionDetails"]).slice(0, 300)}`;
  }
  if (
    method === "Runtime.consoleAPICalled" &&
    (params["type"] === "error" || params["type"] === "warning") &&
    Array.isArray(params["args"])
  ) {
    const args: unknown[] = params["args"];
    const text = args
      .map((arg) =>
        isRecord(arg) ? (arg["value"] ?? arg["description"]) : arg,
      )
      .join(" ");
    return `console.${params["type"]}: ${text.slice(0, 300)}`;
  }
  const entry = params["entry"];
  if (
    method === "Log.entryAdded" &&
    isRecord(entry) &&
    entry["level"] === "error" &&
    typeof entry["text"] === "string"
  ) {
    const url = typeof entry["url"] === "string" ? entry["url"] : "";
    if (url.endsWith("/favicon.ico")) {
      return undefined;
    }
    return `log: ${entry["text"].slice(0, 300)} ${url}`;
  }
  return undefined;
}

async function connectPage(chrome: ChildProcess, profile: string) {
  const portFile = path.join(profile, "DevToolsActivePort");
  await waitFor(
    () => existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n"),
    20000,
  );
  const portText = readFileSync(portFile, "utf8");
  const port = portText.slice(0, portText.indexOf("\n"));
  const list = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets: unknown = await list.json();
  const target: unknown = Array.isArray(targets)
    ? targets.find((t: unknown) => isRecord(t) && t["type"] === "page")
    : undefined;
  if (!isRecord(target) || typeof target["webSocketDebuggerUrl"] !== "string") {
    throw new Error("Chrome has no page to drive");
  }
  const ws = new WebSocket(target["webSocketDebuggerUrl"]);
  await new Promise((resolve) => {
    ws.addEventListener("open", resolve, { once: true });
  });

  let seq = 0;
  const pending = new Map<
    number,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();
  const problems: string[] = [];
  ws.addEventListener("message", (event) => {
    const message: unknown = JSON.parse(String(event.data));
    if (!isRecord(message)) {
      return;
    }
    const waiter =
      typeof message["id"] === "number"
        ? pending.get(message["id"])
        : undefined;
    if (waiter && typeof message["id"] === "number") {
      pending.delete(message["id"]);
      if (message["error"] === undefined) {
        waiter.resolve(message["result"]);
      } else {
        waiter.reject(new Error(JSON.stringify(message["error"])));
      }
      return;
    }
    const problem = isRecord(message["params"])
      ? problemOf(message["method"], message["params"])
      : undefined;
    if (problem !== undefined) {
      problems.push(problem);
    }
  });
  const send = async (
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<unknown> =>
    await new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression: string): Promise<unknown> => {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (!isRecord(r)) {
      throw new Error("Runtime.evaluate gave no result");
    }
    if (r["exceptionDetails"] !== undefined) {
      throw new Error(JSON.stringify(r["exceptionDetails"]).slice(0, 300));
    }
    return isRecord(r["result"]) ? r["result"]["value"] : undefined;
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  const bridge = `window.__SCLANG_RPC__ = { url: "ws://127.0.0.1:${WS_PORT}" };`;
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: REAL ? bridge : FAKE_SCLANG,
  });
  if (plugins) {
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__SC_APP_PLUGINS_URL__ = ${JSON.stringify(plugins.url)};`,
    });
  }
  await send("Page.navigate", { url: URL });
  // Monaco first renders only line 1 and the rest after its first layout: wait until the count holds.
  const count = async () =>
    Number(
      await evaluate(
        "document.querySelectorAll('.monaco-editor .view-lines .view-line').length",
      ),
    );
  let last = -1;
  // The page of a plugin alone has a status line and no editor, and the demo of ui-components has its controls.
  const pluginPage = async () =>
    (await evaluate(
      "!document.querySelector('.code-editor') && !!document.querySelector('[role=status], [data-slot]')",
    )) === true;
  const ready = await waitFor(
    async () => {
      if (await pluginPage()) {
        return true;
      }
      const now = await count();
      const stable = now > 0 && now === last;
      last = now;
      return stable;
    },
    60000,
    300,
  );
  if (ready === null) {
    throw new Error(`the page did not render:\n${problems.join("\n")}`);
  }

  const page = {
    problems,
    evaluate,
    close: () => {
      ws.close();
      chrome.kill();
    },
    async key(combo: string) {
      const parts = combo.split("+");
      const name = parts.pop() ?? "";
      // Only a letter or a digit has its character code as key code: "." would send 46, the code of Delete.
      if (
        !parts.every(isModifier) ||
        !(KEYS.has(name) || /^[A-Za-z0-9]$/u.test(name))
      ) {
        throw new Error(
          `unknown key ${combo}: use ${Object.keys(MODIFIERS).join(", ")}, then ${[...KEYS.keys()].join(", ")}, or one letter or digit`,
        );
      }
      const modifiers = parts.reduce((m, p) => m | MODIFIERS[p], 0);
      const [code, text] = KEYS.get(name) ?? [
        name.toUpperCase().charCodeAt(0),
        name,
      ];
      const base = {
        key: name === "Period" ? "." : name,
        code: name,
        windowsVirtualKeyCode: code,
        nativeVirtualKeyCode: code,
        modifiers,
      };
      // Monaco uses EditContext in Chrome: a plain Enter only inserts a line when the keyDown carries its text.
      const down =
        modifiers === 0 && text !== undefined
          ? { type: "keyDown", text, unmodifiedText: text }
          : { type: "rawKeyDown" };
      await send("Input.dispatchKeyEvent", { ...down, ...base });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    },
    async click(x: number, y: number, modifiers = 0) {
      await send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        modifiers,
      });
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        clickCount: 1,
        modifiers,
      });
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button: "left",
        clickCount: 1,
        modifiers,
      });
    },
    wheel: async (x: number, y: number, deltaY: number, modifiers = 0) =>
      await send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x,
        y,
        deltaX: 0,
        deltaY,
        modifiers,
      }),
    async drag(from: [number, number], to: [number, number]) {
      const [x1, y1] = from;
      const [x2, y2] = to;
      await send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: x1,
        y: y1,
      });
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: x1,
        y: y1,
        button: "left",
        buttons: 1,
        clickCount: 1,
      });
      for (let step = 1; step <= 10; step++) {
        await send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: x1 + ((x2 - x1) * step) / 10,
          y: y1 + ((y2 - y1) * step) / 10,
          button: "left",
          buttons: 1,
        });
      }
      await sleep(DRAG_HOLD);
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: x2,
        y: y2,
        button: "left",
        buttons: 0,
        clickCount: 1,
      });
    },
    type: async (text: string) => await send("Input.insertText", { text }),
    async lines(): Promise<Line[]> {
      const lines =
        await evaluate(`[...document.querySelectorAll('.monaco-editor .view-lines .view-line')]
      .map((el) => ({ text: el.textContent.replace(/\\u00a0/g, ' '), rect: el.getBoundingClientRect().toJSON() }))
      .sort((a, b) => a.rect.top - b.rect.top)`);
      return Array.isArray(lines) ? lines.filter(isLine) : [];
    },
    async lineTexts() {
      const lines = await page.lines();
      return lines.map((l) => l.text);
    },
    async lineRect(text: string) {
      const rect = await waitFor(async () => {
        const lines = await page.lines();
        return lines.find((l) => l.text === text)?.rect;
      }, 3000);
      if (!rect) {
        throw new Error(
          `no editor line with text ${JSON.stringify(text)}: ${JSON.stringify(await page.lineTexts())}`,
        );
      }
      return rect;
    },
    async clickLine(text: string) {
      const r = await page.lineRect(text);
      await page.click(r.left + 1, r.top + r.height / 2);
      await page.key("Home");
    },
    // Shift-clicks past the end of the line, just inside the right edge of the editor.
    async shiftClickLineEnd(text: string) {
      const r = await page.lineRect(text);
      const right = await evaluate(
        "document.querySelector('.code-editor').getBoundingClientRect().right",
      );
      await page.click(
        Number(right) - 30,
        r.top + r.height / 2,
        MODIFIERS.Shift,
      );
    },
    // React renders the resulting state update in a later task, so wait before the next read.
    emit: async (message: unknown) =>
      await evaluate(`(async () => {
      window.__test.current()?.receive(${JSON.stringify(message)});
      await new Promise((r) => setTimeout(r, 50));
    })()`),
    closeSocket: async (code: string) =>
      await evaluate(`(async () => {
      window.__test.current()?.close(${Number(code)});
      await new Promise((r) => setTimeout(r, 50));
    })()`),
    calls: async () =>
      await evaluate("JSON.parse(JSON.stringify(window.__test.calls))"),
    text: async (selector: string) =>
      await evaluate(
        `document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`,
      ),
    async shot(file: string) {
      const shot = await send("Page.captureScreenshot", { format: "png" });
      if (!isRecord(shot) || typeof shot["data"] !== "string") {
        throw new Error("Page.captureScreenshot gave no image");
      }
      const shotPath = path.resolve(OUT, file);
      writeFileSync(shotPath, Buffer.from(shot["data"], "base64"));
      return shotPath;
    },
    async scheme(value: string) {
      await send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-color-scheme", value }],
      });
    },
  };
  return page;
}

async function repl(page: Page) {
  for await (const raw of createInterface({ input: process.stdin })) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const command = line.split(" ", 1)[0] ?? "";
    const arg = line.slice(command.length).trim();
    console.log(`> ${line}`);
    const handlers: Record<string, () => unknown> = {
      lines: async () => await page.lineTexts(),
      "click-line": async () => {
        await page.clickLine(arg);
      },
      "shift-click-line-end": async () => {
        await page.shiftClickLineEnd(arg);
      },
      key: async () => {
        await page.key(arg);
      },
      type: async () => await page.type(arg),
      emit: async () => await page.emit(JSON.parse(arg)),
      close: async () => await page.closeSocket(arg),
      unreachable: async () => await page.emit(UNREACHABLE),
      calls: async () => await page.calls(),
      text: async () => await page.text(arg),
      eval: async () => await page.evaluate(arg),
      shot: async () => await page.shot(arg),
      scheme: async () => {
        await page.scheme(arg);
      },
      wheel: async () => {
        const [x, y, delta, mods = ""] = arg.split(" ");
        const parts = mods === "" ? [] : mods.split("+");
        if (!parts.every(isModifier)) {
          throw new Error(
            `unknown modifier in ${mods}: use ${Object.keys(MODIFIERS).join(", ")}`,
          );
        }
        await page.wheel(
          Number(x),
          Number(y),
          Number(delta),
          parts.reduce((m, p) => m | MODIFIERS[p], 0),
        );
      },
      drag: async () => {
        const [x1, y1, x2, y2] = arg.split(" ").map(Number);
        await page.drag([x1 ?? 0, y1 ?? 0], [x2 ?? 0, y2 ?? 0]);
      },
      errors: () => page.problems,
      sleep: async () => {
        await sleep(Number(arg));
      },
      help: () => HELP,
    };
    const handler = handlers[command];
    if (!handler) {
      console.log(`unknown command ${command}\n${HELP}`);
      continue;
    }
    try {
      const out = await handler();
      if (out !== undefined) {
        console.log(typeof out === "string" ? out : JSON.stringify(out));
      }
    } catch (error) {
      console.log(
        `error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** The center of the element of the page at `index` among those that `selector` finds. */
async function centerOf(
  page: Page,
  selector: string,
  index = 0,
): Promise<[number, number]> {
  const point = await page.evaluate(`(() => {
    const box = document.querySelectorAll(${JSON.stringify(selector)})[${String(index)}]?.getBoundingClientRect();
    return box ? [box.left + box.width / 2, box.top + box.height / 2] : null;
  })()`);
  if (!Array.isArray(point)) {
    throw new TypeError(
      `the page has no element ${selector} at ${String(index)}`,
    );
  }
  return [Number(point[0]), Number(point[1])];
}

/** A check of the smoke: its name, whether it passed, and what it found. */
type Check = (name: string, ok: boolean, detail?: unknown) => void;

/** The checks of the edit mode of the panel of the layout, which end back in the run mode. */
async function layoutChecks(page: Page, check: Check) {
  const switchMode = async (name: string) =>
    await page.evaluate(
      `[...document.querySelectorAll('[aria-label=Mode] button')].find((button) => button.textContent === ${JSON.stringify(name)}).click()`,
    );
  /** The center of the item of the palette whose text is `title`. */
  const paletteItem = async (title: string): Promise<[number, number]> => {
    const point = await page.evaluate(`(() => {
      const item = [...document.querySelectorAll('[data-slot=palette-item]')].find((el) => el.textContent === ${JSON.stringify(title)});
      const box = item?.getBoundingClientRect();
      return box ? [box.left + box.width / 2, box.top + box.height / 2] : null;
    })()`);
    if (!Array.isArray(point)) {
      throw new TypeError(`the palette has no item ${title}`);
    }
    return [Number(point[0]), Number(point[1])];
  };
  const count = async (selector: string) =>
    Number(
      await page.evaluate(
        `document.querySelectorAll(${JSON.stringify(selector)}).length`,
      ),
    );
  await switchMode("Edit");
  await waitFor(async () => (await count("[data-slot=palette-item]")) > 0);
  // Near the top of the zone of the root, which can be taller than the canvas.
  const [rootX] = await centerOf(page, "[data-zone]");
  const rootTop = Number(
    await page.evaluate(
      "document.querySelector('[data-zone]').getBoundingClientRect().top",
    ),
  );
  const nodesBefore = await count("[data-node]");
  await page.drag(await paletteItem("Section"), [rootX, rootTop + 8]);
  await sleep(300);
  check(
    "a drag from the palette to the canvas adds a node",
    (await count("[data-node]")) === nodesBefore + 1 &&
      (await count('[data-widget="Section"]')) === 1,
    { before: nodesBefore, after: await count("[data-node]") },
  );
  await page.drag(
    await paletteItem("Grid"),
    await centerOf(page, '[data-widget="Section"] [data-zone]'),
  );
  await sleep(300);
  await page.drag(
    await paletteItem("Flex"),
    await centerOf(page, '[data-widget="Grid"] [data-zone]'),
  );
  await sleep(300);
  check(
    "a drop on a Grid inside a Section lands in the Grid",
    (await count('[data-widget="Section"] [data-widget="Grid"]')) === 1 &&
      (await count('[data-widget="Grid"] [data-widget="Flex"]')) === 1,
    await page.evaluate(
      "[...document.querySelectorAll('[data-node]')].map((node) => node.dataset.widget).join(' ')",
    ),
  );
  if (plugins) {
    const hits =
      await page.evaluate(`[...document.querySelectorAll('[data-widget*="/"]')].map((node) => {
      const content = node.querySelector('[inert]');
      content?.scrollIntoView({ block: "center" });
      const box = content?.getBoundingClientRect();
      const hit = box && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const frame = node.querySelector('[data-slot=selection-frame]');
      return [node.dataset.widget, Boolean(hit && frame?.contains(hit) && !content.contains(hit))];
    })`);
    const widgets = Array.isArray(hits)
      ? hits.filter((hit) => Array.isArray(hit))
      : [];
    check(
      "in edit mode the point at the center of a control hits its frame, not the widget",
      widgets.length > 0 && widgets.every((hit) => hit[1] === true),
      widgets,
    );
  }
  await switchMode("Run");
}

async function smoke(page: Page) {
  const results: boolean[] = [];
  const check = (name: string, ok: boolean, detail: unknown = "") => {
    results.push(ok);
    const text = typeof detail === "string" ? detail : JSON.stringify(detail);
    console.log(
      `${ok ? "PASS" : "FAIL"} ${name}${text === "" ? "" : ` :: ${text}`}`,
    );
  };
  // With a plugin in the page, its subscribe and perform calls come between those of the editor.
  const lastCall = async () => {
    const calls = await page.calls();
    return Array.isArray(calls)
      ? calls
          .filter(isRecord)
          .filter((call) => call["method"] === "eval")
          .at(-1)
      : undefined;
  };
  const lastCode = async () => {
    const call = await lastCall();
    return isRecord(call?.["params"]) ? call["params"]["code"] : undefined;
  };
  const flash = async () =>
    Number(
      await page.evaluate("document.querySelectorAll('.eval-flash').length"),
    );
  const lineTexts = async () => JSON.stringify(await page.lineTexts());

  const output = async () => String(await page.text(".output"));
  /** Whether the output panel shows `text`. */
  const outputShows = async (text: string) => {
    const shown = await output();
    return shown.includes(text);
  };
  /** Whether the LED of the status bar has the color of the custom property `token`. */
  const ledColor = async () =>
    String(
      await page.evaluate(
        `getComputedStyle(document.querySelector(".status [data-slot=led]")).color`,
      ),
    );
  /** Whether the status bar shows the version and the port of the hello of the fake sclang. */
  const showsReady = async () => {
    const status = String(await page.text(".status"));
    return status.includes("3.14.1") && status.includes("57120");
  };
  check("status bar shows ready", Boolean(await waitFor(showsReady, 5000)));
  const readyColor = await ledColor();
  check(
    "StrictMode: one WebSocket",
    (await page.evaluate("window.__test.sockets.length")) === 1,
  );
  const chrome = await page.evaluate(`(() => {
    const hover = document.createElement("div");
    hover.className = "monaco-hover";
    hover.innerHTML = "<ul><li>item</li></ul><h3>title</h3><blockquote>quote</blockquote>";
    document.querySelector(".monaco-editor").append(hover);
    const style = (element) => getComputedStyle(element);
    const values = [
      style(document.documentElement).lineHeight,
      style(document.querySelector(".output pre")).tabSize,
      style(hover.querySelector("ul")).listStyleType,
      style(hover.querySelector("h3")).fontWeight,
      style(hover.querySelector("blockquote")).marginTop !== "0px",
      style(hover.querySelector("ul")).boxSizing,
    ];
    hover.remove();
    return values.join(" ");
  })()`);
  /** The brightness of the background of the editor, from 0 for black to 1 for white. */
  const editorBrightness = async () =>
    Number(
      await page.evaluate(`(() => {
        const color = getComputedStyle(document.querySelector(".monaco-editor-background")).backgroundColor;
        const [red, green, blue] = color.match(/[\\d.]+/gu).map(Number);
        return (red + green + blue) / 765;
      })()`),
    );
  await page.scheme("dark");
  const dark = await waitFor(
    async () => (await editorBrightness()) < 0.3,
    3000,
  );
  await page.scheme("light");
  const light = await waitFor(
    async () => (await editorBrightness()) > 0.7,
    3000,
  );
  await page.scheme("");
  check(
    "the theme of the editor follows the color scheme of the system",
    Boolean(dark) && Boolean(light),
    { dark: Boolean(dark), light: Boolean(light) },
  );
  check(
    "the window keeps the styles that the reset of ui-components changes",
    chrome === "normal 8 disc 700 true content-box",
    String(chrome),
  );

  if (plugins) {
    // The node of a widget of a plugin, whose type is `<plugin id>/<widget id>`. The alerts of the app inside it are
    // no drawn component.
    const widget = '[data-widget*="/"]';
    const drawn = async () =>
      Number(
        await page.evaluate(
          `[...document.querySelectorAll('${widget}')].filter((el) => el.querySelector('[class]:not(.plugin-failure, .plugin-failure *)')).length`,
        ),
      );
    check(
      "the plugins of the catalog draw their components",
      Boolean(await waitFor(async () => (await drawn()) > 0, 10000)),
    );
    // The elements of the shared components of ui-components carry a data-slot, and their classes are shared. The
    // panel of the plugins is one of them too. Each class comes with the plugin id of its widget, before a space.
    const listed = await page.evaluate(
      `[...document.querySelectorAll('${widget} [class]:not(${widget} [data-slot], ${widget} [data-slot] *)')].flatMap((el) => [...el.classList].map((name) => el.closest('${widget}').dataset.widget.split('/')[0] + ' ' + name))`,
    );
    const classes = Array.isArray(listed)
      ? listed.filter((name): name is string => typeof name === "string")
      : [];
    const foreign = classes.filter((entry) => {
      const [plugin = "", name = ""] = entry.split(" ");
      return !name.startsWith(`${plugin}__`);
    });
    check(
      "the classes of the components carry the id of their plugin",
      classes.length > 0 && foreign.length === 0,
      foreign.join(" "),
    );
  }

  await layoutChecks(page, check);

  const before = await lineTexts();
  await page.clickLine("1 + 2");
  await page.key("Meta+Enter");
  const flashed = await waitFor(async () => (await flash()) > 0, 150, 10);
  check(
    "Cmd+Enter evaluates the cursor line",
    (await lastCode()) === "1 + 2",
    JSON.stringify(await lastCall()),
  );
  check("evaluated line flashes", Boolean(flashed));
  await sleep(350);
  check("flash clears", (await flash()) === 0);
  const after = await lineTexts();
  check(
    "Cmd+Enter inserts no line",
    after === before,
    after === before ? "" : `${before} -> ${after}`,
  );
  check(
    "the output shows the result",
    Boolean(await waitFor(async () => await outputShows("-> 3"), 2000)),
    await output(),
  );

  // The 2 of 1 + 2: the line and the region of the cursor give other code.
  await page.clickLine("1 + 2");
  for (let step = 0; step < 4; step++) {
    await page.key("ArrowRight");
  }
  await page.key("Shift+End");
  await page.key("Meta+Enter");
  check(
    "Cmd+Enter evaluates the selection, not its line",
    (await lastCode()) === "2",
    JSON.stringify(await lastCall()),
  );

  await page.clickLine("var a = 1;");
  await page.key("Meta+Enter");
  check(
    "Cmd+Enter inside a region evaluates the region",
    (await lastCode()) === "(\nvar a = 1;\na + 1\n)",
    JSON.stringify(await lastCall()),
  );

  await page.key("Meta+Period");
  await sleep(400);
  check(
    "Cmd+. evaluates thisProcess.stop",
    String(await lastCode()).includes("thisProcess.stop"),
    JSON.stringify(await lastCall()),
  );
  const popups =
    await page.evaluate(`[...document.querySelectorAll('.monaco-editor-overlaymessage, .action-widget, .context-view')]
    .filter((el) => el.offsetParent !== null && el.textContent.trim() !== '').map((el) => el.textContent.trim()).join(' | ')`);
  check("Cmd+. opens no Quick Fix", popups === "", popups);

  await page.clickLine(")");
  await page.key("End");
  for (const text of [
    "// comment",
    "~notes = \\sym;",
    "SinOsc.ar(440);",
    "nil.foo",
    "lines",
  ]) {
    await page.key("Enter");
    await page.type(text);
  }
  await sleep(300);
  const colors = await page.evaluate(`(() => {
    const spans = [...document.querySelectorAll('.monaco-editor .view-lines .view-line span span')];
    const color = (t) => { const s = spans.find((s) => s.textContent.replace(/\\u00a0/g, ' ').trim() === t); return s ? getComputedStyle(s).color : 'missing'; };
    return { keyword: color('var'), class: color('SinOsc'), envVar: color('~notes'), symbol: color('\\\\sym'), string: color('"Hello from sclang"'), comment: color('// comment') };
  })()`);
  const tokenColors = isRecord(colors) ? Object.values(colors) : [];
  check(
    "six token kinds, six colors",
    new Set(tokenColors).size === 6 && !tokenColors.includes("missing"),
    JSON.stringify(colors),
  );

  await page.clickLine("nil.foo");
  await page.key("Meta+Enter");
  check(
    "the output shows an error",
    Boolean(
      await waitFor(
        async () => await outputShows("ERROR: Message 'foo' not understood."),
        2000,
      ),
    ),
    await output(),
  );

  await page.emit(UNREACHABLE);
  check(
    "status bar shows a gone sclang",
    Boolean(
      await waitFor(
        async () => (await page.text(".status")) === "sclang is not connected",
        2000,
      ),
    ),
  );
  check(
    "the LED of the status bar changes its color when sclang is gone",
    (await ledColor()) !== readyColor,
  );
  // The eval ends the silence of the fake sclang. The next hello comes about 3 s after unreachable.
  await page.clickLine("1 + 2");
  await page.key("Meta+Enter");
  check(
    "the status bar shows ready again once sclang answers again",
    Boolean(await waitFor(showsReady, 5000)),
  );

  await page.clickLine("lines");
  await page.key("Meta+Enter");
  await waitFor(async () => await outputShows("line 299"), 2000);
  await sleep(100);
  const atBottom = async () =>
    await page.evaluate(
      "(() => { const p = document.querySelector('.output [data-slot=log-view-viewport]'); return p.scrollHeight - p.scrollTop - p.clientHeight < 4; })()",
    );
  check("the output follows new text", (await atBottom()) === true);
  const panel = await page.evaluate(
    "document.querySelector('.output [data-slot=log-view-viewport]').getBoundingClientRect().toJSON()",
  );
  if (!isRecord(panel)) {
    throw new Error("the output panel has no rectangle");
  }
  // A real wheel event: assigning scrollTop from a script fires no 'scroll' event in headless Chrome.
  await page.wheel(
    Number(panel["left"]) + 50,
    Number(panel["top"]) + 30,
    -100000,
  );
  await sleep(300);
  await page.key("Meta+Enter");
  await sleep(200);
  check(
    "the output stays put when scrolled up",
    (await page.evaluate(
      "document.querySelector('.output [data-slot=log-view-viewport]').scrollTop",
    )) === 0,
  );

  console.log("screenshot:", await page.shot("frontend.png"));

  await page.evaluate(
    "document.querySelector('.output [aria-label=Clear]').click()",
  );
  check(
    "the clear button empties the output panel",
    Boolean(await waitFor(async () => (await output()) === "", 2000)),
    await output(),
  );
  // The output was scrolled up before the Clear.
  await page.clickLine("lines");
  await page.key("Meta+Enter");
  await waitFor(async () => await outputShows("line 299"), 2000);
  await sleep(100);
  check(
    "the output follows new text after a Clear",
    (await atBottom()) === true,
  );
  // The first handle sits between the editor and the output, the second between them and the plugin panel.
  const [handleX, handleY] = await centerOf(
    page,
    "[data-slot=resizable-handle]",
  );
  await page.drag([handleX, handleY], [handleX, handleY + 80]);
  await sleep(300);
  check(
    "the output stays at its end when its panel gets shorter",
    (await atBottom()) === true,
  );

  const editorWidth = async () =>
    Number(
      await page.evaluate(
        "document.querySelector('.monaco-editor').getBoundingClientRect().width",
      ),
    );
  const editorBefore = await editorWidth();
  const [splitX, splitY] = await centerOf(
    page,
    "[data-slot=resizable-handle]",
    1,
  );
  await page.drag([splitX, splitY], [splitX - 200, splitY]);
  await sleep(300);
  const editorAfter = await editorWidth();
  check(
    "a drag on the handle between the editor and the panel resizes the editor",
    editorBefore - editorAfter > 150,
    { before: editorBefore, after: editorAfter },
  );
  check(
    "no console errors",
    page.problems.length === 0,
    page.problems.join("\n"),
  );
  const failed = results.filter((ok) => !ok).length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  return failed === 0;
}

if (mode !== "smoke" && mode !== "repl") {
  console.log(`usage: driver.ts smoke|repl [--out DIR]\n${HELP}`);
  process.exit(2);
}
let server: ChildProcess | null | undefined;
let page: Page | undefined;
let ok = false;
try {
  server = await startDevServer();
  if (PLUGINS_DIR !== undefined) {
    plugins = await servePlugins(PLUGINS_DIR);
  }
  page = await openPage();
  if (mode === "smoke") {
    ok = await smoke(page);
  } else {
    await repl(page);
    ok = true;
  }
} catch (error) {
  console.log(
    `error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
} finally {
  page?.close();
  server?.kill();
  plugins?.server.close();
}
process.exit(ok ? 0 : 1);
