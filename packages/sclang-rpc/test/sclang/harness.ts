// The bench of the tests that run the real sclang: each test starts its own sclang, which connects
// to the TCP port of the test. The messages of each test go to .protocol-check/<test>.ts, which
// `npm run test:sclang` type-checks against src/protocol.ts.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import dgram from "node:dgram";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeRequest } from "../../src/codec.ts";
import { DISCONNECTED, NOT_CONNECTED, RpcError, SclangClient, TIMEOUT as CLIENT_TIMEOUT } from "../../src/client.ts";
import type { Info, Json, ObjectRef } from "../../src/protocol.ts";
import { tcpTransport } from "../../src/node.ts";
import type { Transport } from "../../src/transport.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures");
const CHECK_DIR = path.join(HERE, "..", ".protocol-check");
const SCLANG = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";

export const TIMEOUT = 10_000;
export const QUARK = path.resolve(HERE, "../../../../quarks/TauriIPC");

type Event = { kind: "notification"; method: string; params: unknown } | { kind: "disconnected" } | { kind: "exited"; code: number | null };

type Message = { [key: string]: unknown };

export interface LaunchOptions {
  /** A language configuration for -l, in YAML. */
  yaml?: string;
  /** Milliseconds after the start of sclang before the test listens on its port. */
  listenAfter?: number;
}

/** One sclang and its connection to the test. */
export class Session {
  readonly name: string;
  readonly token = randomBytes(16).toString("hex");
  readonly udpPort: number;
  ready!: Info;
  post = "";
  private readonly server: net.Server;
  private readonly child: ChildProcess;
  private transport: Transport | undefined;
  private current: SclangClient | undefined;
  private readonly events: Event[] = [];
  private cursor = 0;
  private readonly strays: Message[] = [];
  private readonly wakers = new Set<() => void>();
  private readonly lines: string[] = [];

  /** Starts sclang with the classes of the tests, and waits for the bridge. */
  static async start(name: string, options: LaunchOptions = {}): Promise<Session> {
    const session = await Session.launch(name, options);
    session.ready = (await session.notification("ready", 60_000)) as Info;
    return session;
  }

  /** Starts sclang with the classes of the tests, without waiting for the bridge. */
  static async launch(name: string, options: LaunchOptions = {}): Promise<Session> {
    const server = net.createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = (server.address() as net.AddressInfo).port;
    if (options.listenAfter !== undefined) {
      server.close();
      await once(server, "close");
      setTimeout(() => server.listen(port, "127.0.0.1"), options.listenAfter);
    }
    return new Session(name, server, port, await freeUdpPort(), options);
  }

  private constructor(name: string, server: net.Server, port: number, udpPort: number, options: LaunchOptions) {
    this.name = name;
    this.server = server;
    this.udpPort = udpPort;
    const args = ["-u", String(udpPort)];
    if (options.yaml) {
      const config = path.join(mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-")), `${name}.yaml`);
      writeFileSync(config, options.yaml);
      args.push("-l", config);
    }
    this.child = spawnSclang(port, this.token, args);
    const decoder = new TextDecoder();
    const output = (chunk: Buffer) => {
      this.post += decoder.decode(chunk, { stream: true });
      this.wake();
    };
    this.child.stdout?.on("data", output);
    this.child.stderr?.on("data", output);
    this.child.on("exit", (code) => this.push({ kind: "exited", code }));
    server.on("connection", (socket) => this.connect(socket));
  }

  get pid(): number {
    return this.child.pid ?? -1;
  }

  /** The client of the current connection of sclang. */
  get client(): SclangClient {
    if (!this.current) throw new Error("sclang is not connected");
    return this.current;
  }

  /** Closes the connection of sclang from the side of the test. */
  dropConnection() {
    this.transport?.close();
  }

  /** Writes `code` to the stdin of sclang, which evaluates it and posts the result. */
  stdin(code: string) {
    this.child.stdin?.write(`${code}\f`);
  }

  /** Waits for the notification `method` and returns its params. */
  async notification(method: string, timeout = TIMEOUT): Promise<unknown> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const event = await this.nextEvent(deadline);
      if (!event) throw new Error(`no ${method} notification within ${timeout} ms:\n${this.post.slice(-2000)}`);
      if (event.kind === "notification" && event.method === method) return event.params;
      if (event.kind === "exited") throw new Error(`sclang exited with code ${event.code}:\n${this.post.slice(-2000)}`);
    }
  }

  /** Fails if the notification `method` arrives within `timeout`. */
  async noNotification(method: string, timeout: number) {
    const deadline = Date.now() + timeout;
    for (let event = await this.nextEvent(deadline); event; event = await this.nextEvent(deadline)) {
      if (event.kind === "notification" && event.method === method) throw new Error(`unexpected ${method}: ${JSON.stringify(event.params)}`);
    }
  }

  /** Waits until the connection of sclang closes. */
  async disconnected(timeout = TIMEOUT) {
    const deadline = Date.now() + timeout;
    for (let event = await this.nextEvent(deadline); event; event = await this.nextEvent(deadline)) {
      if (event.kind === "disconnected") return;
    }
    throw new Error(`sclang still connected after ${timeout} ms`);
  }

  async postContaining(text: string, timeout = TIMEOUT) {
    await this.until(() => this.post.includes(text), timeout, () => `the post never showed ${JSON.stringify(text)}:\n${this.post}`);
  }

  /** Calls `method` with `params`, whose request protocol.ts must accept, or reject with `check: "invalid"`. */
  async call(method: string, params?: Json, options: { timeout?: number; check?: "valid" | "invalid" } = {}) {
    const request: Message = { jsonrpc: "2.0", id: "1", method };
    if (params !== undefined) request.params = params;
    let response: Message;
    let outcome: { result: any } | { error: RpcError };
    try {
      const result = await this.anyRequest(method, params, options.timeout ?? TIMEOUT);
      response = { jsonrpc: "2.0", id: "1", result: result ?? null };
      outcome = { result };
    } catch (error) {
      if (!(error instanceof RpcError)) throw error;
      const failure = { code: error.code, message: error.message, ...(error.data ? { data: error.data } : {}) };
      if (([NOT_CONNECTED, CLIENT_TIMEOUT, DISCONNECTED] as number[]).includes(error.code)) {
        this.record(`${JSON.stringify(failure)} satisfies RpcFailure`);
        return { error };
      }
      response = { jsonrpc: "2.0", id: "1", error: failure };
      outcome = { error };
    }
    const exchange = `{ request: ${JSON.stringify(request)}, response: ${JSON.stringify(response)} } satisfies Exchange<${JSON.stringify(method)}>`;
    this.record(options.check === "invalid" ? `// @ts-expect-error: protocol.ts rejects these params\n  ${exchange}` : exchange);
    return outcome;
  }

  async ok(method: string, params?: Json): Promise<any> {
    const outcome = await this.call(method, params);
    if ("error" in outcome) throw new Error(`${method} ${JSON.stringify(params)} failed: ${outcome.error.code} ${outcome.error.message}`);
    return outcome.result;
  }

  async err(method: string, params?: Json, check: "valid" | "invalid" = "valid"): Promise<RpcError> {
    const outcome = await this.call(method, params, { check });
    if (!("error" in outcome)) throw new Error(`${method} ${JSON.stringify(params)} should fail`);
    return outcome.error;
  }

  /** The description of the result of `code`. */
  async eval(code: string): Promise<ObjectRef> {
    return (await this.ok("eval", { code })).ref;
  }

  /** Calls a method that protocol.ts does not know, and records only the response. */
  async callUnknown(method: string): Promise<RpcError> {
    try {
      await this.anyRequest(method, undefined, TIMEOUT);
    } catch (error) {
      if (!(error instanceof RpcError)) throw error;
      this.record(`${JSON.stringify({ jsonrpc: "2.0", id: "1", error: { code: error.code, message: error.message } })} satisfies Failure`);
      return error;
    }
    throw new Error(`${method} should fail`);
  }

  /** Sends `json` as it is, with `token`, and returns the next response that answers no request. */
  async raw(token: string, json: string, timeout: number): Promise<Message | undefined> {
    const seen = this.strays.length;
    this.transport?.send(encodeRequest(token, json));
    try {
      await this.until(() => this.strays.length > seen, timeout, () => "no response");
    } catch {
      return undefined;
    }
    const response = this.strays[seen];
    this.record(`${JSON.stringify(response)} satisfies Failure`);
    return response;
  }

  /** Sends one LSP message to the language server with lsp.message. */
  async lspSend(message: unknown) {
    await this.ok("lsp.message", { message: JSON.stringify(message) });
  }

  /** Sends an LSP request and returns its response. With `resultType`, the recorded response must satisfy that type of vscode-languageserver-protocol. */
  async lspRequest(id: number, method: string, params: unknown, resultType?: string): Promise<any> {
    await this.lspSend({ jsonrpc: "2.0", id, method, params });
    const deadline = Date.now() + TIMEOUT;
    for (;;) {
      const params = (await this.notification("lsp", deadline - Date.now())) as { message: string };
      const message = JSON.parse(params.message);
      if (message.id === id && !("method" in message)) {
        if (resultType) this.record(`${JSON.stringify(message)} satisfies LspResponse<${resultType}>`);
        return message;
      }
    }
  }

  async [Symbol.asyncDispose]() {
    const lines = this.lines.join(",\n  ");
    const source = `// Generated by the sclang test ${this.name}: the messages it exchanged with sclang.
import type { AllMethods, AnyMethodName, Failure, Notification, Request, Success } from "../../src/protocol.ts";
import type { RpcFailure } from "../../src/client.ts";
import type * as Lsp from "vscode-languageserver-protocol";

type Exchange<M extends AnyMethodName> = {
  request: Extract<Request, { method: M }>;
  response: Success<AllMethods[M]["result"]> | Failure;
};

type LspResponse<R> = { jsonrpc?: "2.0"; id: number | string; result: R };

export const messages = [
  ${lines},
];
`;
    mkdirSync(CHECK_DIR, { recursive: true });
    writeFileSync(path.join(CHECK_DIR, `${this.name}.ts`), source);
    this.current?.close();
    await stopSclang(this.child);
    this.server.close();
  }

  private connect(socket: net.Socket) {
    const transport = tcpTransport(socket);
    const client = new SclangClient(transport, { token: this.token, timeout: TIMEOUT });
    client.onNotification((method, params) => {
      this.record(`${JSON.stringify({ jsonrpc: "2.0", method, params })} satisfies Notification`);
      this.push({ kind: "notification", method, params });
    });
    client.onStray((message) => {
      this.strays.push(message);
      this.wake();
    });
    transport.onClose(() => this.push({ kind: "disconnected" }));
    this.transport = transport;
    this.current = client;
  }

  private anyRequest(method: string, params: Json | undefined, timeout: number): Promise<unknown> {
    const request = this.client.request as (method: string, params?: Json, options?: { timeout: number }) => Promise<unknown>;
    return request.call(this.client, method, params, { timeout });
  }

  private record(line: string) {
    this.lines.push(line);
  }

  private push(event: Event) {
    this.events.push(event);
    this.wake();
  }

  private wake() {
    for (const wake of [...this.wakers]) wake();
  }

  private async nextEvent(deadline: number): Promise<Event | undefined> {
    await this.until(() => this.cursor < this.events.length, deadline - Date.now(), () => "").catch(() => {});
    return this.cursor < this.events.length ? this.events[this.cursor++] : undefined;
  }

  private until(condition: () => boolean, timeout: number, describe: () => string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (condition()) return resolve();
      const check = () => {
        if (!condition()) return;
        done();
        resolve();
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(describe()));
      }, Math.max(0, timeout));
      const done = () => {
        clearTimeout(timer);
        this.wakers.delete(check);
      };
      this.wakers.add(check);
    });
  }
}

/** Starts sclang -i tauri with the classes of the tests. It connects to the bridge at `port`. */
export function spawnSclang(port: number, token: string, args: string[] = []): ChildProcess {
  return spawn(SCLANG, ["-i", "tauri", ...args, "--include-path", FIXTURES], {
    env: { ...process.env, TAURI_IPC_PORT: String(port), TAURI_IPC_TOKEN: token },
    stdio: ["pipe", "pipe", "pipe"],
  });
}

/** Sends 0.exit to sclang, and kills it if it still runs after 2 s. */
export async function stopSclang(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.stdin?.write("0.exit\x1b");
  const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
  await exited;
  clearTimeout(timer);
}

/** The handle of `reference`, which must have one. */
export function handle(reference: ObjectRef): number {
  if (typeof reference.handle !== "number") throw new Error(`no handle in ${JSON.stringify(reference)}`);
  return reference.handle;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function freeUdpPort(): Promise<number> {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "0.0.0.0");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  return port;
}
