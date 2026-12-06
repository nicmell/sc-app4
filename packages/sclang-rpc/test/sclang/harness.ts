// The bench of the tests that run the real sclang: each test starts its own sclang on a free UDP
// port, and talks to it over UDP. The messages of each test go to .protocol-check/<test>.ts, which
// `npm run test:sclang` type-checks against src/protocol.ts.
import { spawn, type ChildProcess } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeRequest } from "../../src/codec.ts";
import { DISCONNECTED, NOT_CONNECTED, RpcError, SclangClient, TIMEOUT as CLIENT_TIMEOUT } from "../../src/client.ts";
import type { LspChannel } from "../../src/lsp.ts";
import type { Info, Json, ObjectRef } from "../../src/protocol.ts";
import { connectUdp, udpTransport } from "../../src/node.ts";
import type { Transport } from "../../src/transport.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures");
const CHECK_DIR = path.join(HERE, "..", ".protocol-check");
const SCLANG = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";

export const TIMEOUT = 10_000;
export const QUARK = path.resolve(HERE, "../../../../quarks/RPC");

type Event = { kind: "notification"; method: string; params: unknown } | { kind: "exited"; code: number | null };

type Message = { [key: string]: unknown };

export interface LaunchOptions {
  /** A language configuration for -l, in YAML. */
  yaml?: string;
  /** Variables for the environment of sclang, over those of the session. An undefined value removes the variable. */
  env?: { [key: string]: string | undefined };
  /** The IDE name of -i: rpc by default. */
  ide?: string;
  /** Opens an `LspLink`, whose port sclang gets as SCLANG_LSP_PORT. Without it, sclang has no SCLANG_LSP_PORT. */
  lsp?: boolean;
  /** Opens a `QuarkClient`, another client of the LanguageServer quark, which initializes the quark before the first hello. */
  quarkClient?: boolean;
}

/** One sclang and the client of the test. */
export class Session {
  readonly name: string;
  readonly ide: string;
  readonly udpPort: number;
  /** The first answer to hello. */
  info!: Info;
  /** The link of the language server, with the option `lsp`. */
  readonly lsp: LspLink | undefined;
  /** The other client of the LanguageServer quark, with the option `quarkClient`. */
  readonly quarkClient: QuarkClient | undefined;
  post = "";
  private readonly child: ChildProcess;
  private transport: Transport | undefined;
  private current: SclangClient | undefined;
  private readonly events: Event[] = [];
  private cursor = 0;
  private readonly strays: Message[] = [];
  private readonly wakers = new Set<() => void>();
  private readonly lines: string[] = [];

  /** Starts sclang with the classes of the tests, and waits until it answers hello. */
  static async start(name: string, options: LaunchOptions = {}): Promise<Session> {
    const lsp = options.lsp ? await LspLink.open() : undefined;
    const quarkClient = options.quarkClient ? await QuarkClient.open() : undefined;
    const env = { SCLANG_LSP_PORT: lsp && String(lsp.port), ...quarkClient?.env, ...options.env };
    const session = new Session(name, await freeUdpPort(), { ...options, env }, lsp, quarkClient);
    await session.connect();
    if (quarkClient) {
      // With SCLANG_LSP_ENABLE, the quark runs StartUp, and with it the RPC, only at the initialize of its client.
      await session.postContaining("***LSP READY***", 60_000);
      await quarkClient.initialize();
    }
    session.info = await session.answered();
    return session;
  }

  private constructor(name: string, udpPort: number, options: LaunchOptions, lsp: LspLink | undefined, quarkClient: QuarkClient | undefined) {
    this.name = name;
    this.udpPort = udpPort;
    this.lsp = lsp;
    this.quarkClient = quarkClient;
    const args: string[] = [];
    if (options.yaml) {
      const config = path.join(mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-")), `${name}.yaml`);
      writeFileSync(config, options.yaml);
      args.push("-l", config);
    }
    this.ide = options.ide ?? "rpc";
    this.child = spawnSclang(udpPort, { args, env: options.env, ide: this.ide });
    const decoder = new TextDecoder();
    const output = (chunk: Buffer) => {
      this.post += decoder.decode(chunk, { stream: true });
      this.wake();
    };
    this.child.stdout?.on("data", output);
    this.child.stderr?.on("data", output);
    this.child.on("exit", (code) => this.push({ kind: "exited", code }));
  }

  get pid(): number {
    return this.child.pid ?? -1;
  }

  /** The client of the current connection of sclang. */
  get client(): SclangClient {
    if (!this.current) throw new Error("sclang is not connected");
    return this.current;
  }

  /** Writes `code` to the stdin of sclang, which evaluates it and posts the result. */
  stdin(code: string) {
    this.child.stdin?.write(code + endOfCode(this.ide));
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

  /** Asks hello until sclang answers, and returns its answer. */
  answered(timeout = 60_000): Promise<Info> {
    return waitForHello(this.client, timeout, () => this.post.slice(-2000));
  }

  /** Waits until sclang exits. */
  async exited(timeout = TIMEOUT) {
    const deadline = Date.now() + timeout;
    for (let event = await this.nextEvent(deadline); event; event = await this.nextEvent(deadline)) {
      if (event.kind === "exited") return;
    }
    throw new Error(`sclang still runs after ${timeout} ms`);
  }

  /** Waits until the post shows `text` after the character `from`. */
  async postContaining(text: string, timeout = TIMEOUT, from = 0) {
    await this.until(() => this.post.indexOf(text, from) >= 0, timeout, () => `the post never showed ${JSON.stringify(text)}:\n${this.post}`);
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

  /** Sends `json` as it is, and returns the next response that answers no request. */
  async raw(json: string, timeout: number): Promise<Message | undefined> {
    const seen = this.strays.length;
    this.transport?.send(encodeRequest(json));
    try {
      await this.until(() => this.strays.length > seen, timeout, () => "no response");
    } catch {
      return undefined;
    }
    const response = this.strays[seen];
    this.record(`${JSON.stringify(response)} satisfies Failure`);
    return response;
  }

  /** Sends one LSP message to the language server, through the link. */
  async lspSend(message: unknown) {
    await this.lspLink().send(JSON.stringify(message));
  }

  /** Sends an LSP request and returns its response. With `resultType`, the recorded response must satisfy that type of vscode-languageserver-protocol. */
  async lspRequest(id: number, method: string, params: unknown, resultType?: string): Promise<any> {
    const link = this.lspLink();
    let index = link.received.length;
    await this.lspSend({ jsonrpc: "2.0", id, method, params });
    const deadline = Date.now() + TIMEOUT;
    for (;;) {
      const message = JSON.parse(await link.body(index++, deadline - Date.now()));
      if (message.id === id && !("method" in message)) {
        if (resultType) this.record(`${JSON.stringify(message)} satisfies LspResponse<${resultType}>`);
        return message;
      }
    }
  }

  private lspLink(): LspLink {
    if (!this.lsp) throw new Error("the session has no link of the language server: start it with { lsp: true }");
    return this.lsp;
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
    this.lsp?.close();
    this.quarkClient?.close();
    await stopSclang(this.child, this.ide);
  }

  private async connect() {
    const transport = udpTransport(await connectUdp("127.0.0.1", this.udpPort));
    const client = new SclangClient(transport, { timeout: TIMEOUT });
    client.onNotification((method, params) => {
      this.record(`${JSON.stringify({ jsonrpc: "2.0", method, params })} satisfies Notification`);
      this.push({ kind: "notification", method, params });
    });
    client.onStray((message) => {
      this.strays.push(message);
      this.wake();
    });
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

/**
 * The part of the Rust bridge that the language server uses: a TCP server where sclang dials, which sends each message
 * to sclang as `/lsp` with a blob, and cuts the stream of sclang at each Content-Length. A new connection replaces the
 * one before it.
 */
export class LspLink {
  readonly port: number;
  /** The bodies of the messages of sclang, in order. */
  readonly received: string[] = [];
  /** How many times sclang dialed. */
  connections = 0;
  private socket: Socket | undefined;
  private buffer = Buffer.alloc(0);
  private readonly server: Server;
  private readonly listeners = new Set<(text: string) => void>();

  static async open(): Promise<LspLink> {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    return new LspLink(server);
  }

  private constructor(server: Server) {
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    server.on("connection", (socket) => {
      this.socket?.destroy();
      this.socket = socket;
      this.buffer = Buffer.alloc(0);
      this.connections++;
      socket.on("data", (chunk) => this.read(chunk));
      socket.on("close", () => {
        if (this.socket === socket) this.socket = undefined;
      });
      socket.on("error", () => {});
    });
  }

  /** Sends `text` to the language server, once sclang has dialed. */
  async send(text: string, timeout = TIMEOUT) {
    await poll(() => this.socket !== undefined, timeout, "sclang never dialed the language server");
    this.socket!.write(oscLspMessage(Buffer.from(text)));
  }

  /** The body at `index` of `received`, once it arrives. */
  async body(index: number, timeout = TIMEOUT): Promise<string> {
    await poll(() => this.received.length > index, timeout, `no message ${index} of the language server`);
    return this.received[index];
  }

  /** A channel of the session of `sclang-rpc` over the link: it sends each text, and delivers each body that arrives after it opens. */
  channel(): LspChannel {
    let open = true;
    return {
      send: (text) => {
        if (!open || !this.socket) throw new Error("the channel of the language server is closed");
        this.socket.write(oscLspMessage(Buffer.from(text)));
      },
      onMessage: (listener) => {
        const deliver = (text: string) => open && listener(text);
        this.listeners.add(deliver);
        return () => this.listeners.delete(deliver);
      },
      onClose: () => () => {},
      close: () => {
        open = false;
      },
    };
  }

  /** Waits until sclang closes its connection. */
  async closed(timeout = TIMEOUT) {
    await poll(() => this.socket === undefined, timeout, "sclang kept its connection of the language server");
  }

  close() {
    this.socket?.destroy();
    this.server.close();
  }

  private read(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const end = this.buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(/Content-Length: *(\d+)/i.exec(this.buffer.subarray(0, end).toString())?.[1]);
      if (!Number.isInteger(length)) throw new Error(`a header without Content-Length: ${this.buffer.subarray(0, end)}`);
      if (this.buffer.length < end + 4 + length) return;
      const body = this.buffer.subarray(end + 4, end + 4 + length).toString();
      this.buffer = this.buffer.subarray(end + 4 + length);
      this.received.push(body);
      for (const listener of [...this.listeners]) listener(body);
    }
  }
}

/** A capability for each provider of the LanguageServer quark, as an IDE gives them. */
const QUARK_CLIENT_CAPABILITIES = {
  textDocument: {
    synchronization: { didSave: true },
    completion: { completionItem: { snippetSupport: true } },
    hover: { contentFormat: ["markdown", "plaintext"] },
    signatureHelp: {}, definition: {}, declaration: {}, implementation: {}, references: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true }, foldingRange: {}, codeLens: {}, selectionRange: {},
    formatting: {}, onTypeFormatting: {}, evaluation: {},
  },
  workspace: { configuration: true, symbol: {}, executeCommand: {} },
  window: { showDocument: { support: true } },
  supercollider: { serverStatus: {}, controlPanel: {}, controlPanelChange: {} },
};

/**
 * Another client of the LanguageServer quark, as an IDE runs it. With SCLANG_LSP_ENABLE, the quark reads raw UDP
 * datagrams at SCLANG_LSP_CLIENTPORT, and sends its stream of messages to SCLANG_LSP_SERVERPORT. The client answers
 * each request of the server with nulls.
 */
export class QuarkClient {
  /** The messages of sclang, in order. */
  readonly received: Message[] = [];
  /** The capabilities of the response to its initialize. */
  capabilities: { [key: string]: any } = {};
  private buffer = Buffer.alloc(0);
  private readonly socket: dgram.Socket;
  private readonly sclangPort: number;

  static async open(): Promise<QuarkClient> {
    const socket = dgram.createSocket("udp4");
    socket.bind(0, "127.0.0.1");
    await once(socket, "listening");
    return new QuarkClient(socket, await freeUdpPort());
  }

  private constructor(socket: dgram.Socket, sclangPort: number) {
    this.socket = socket;
    this.sclangPort = sclangPort;
    socket.on("message", (chunk) => this.read(chunk));
  }

  /** The variables that make sclang start the quark for this client. */
  get env(): { [key: string]: string } {
    return {
      SCLANG_LSP_ENABLE: "1",
      SCLANG_LSP_CLIENTPORT: String(this.sclangPort),
      SCLANG_LSP_SERVERPORT: String(this.socket.address().port),
    };
  }

  /** Sends initialize, with a capability for each provider of the quark, then initialized. */
  async initialize() {
    const response = await this.request(0, "initialize", { processId: null, rootUri: null, capabilities: QUARK_CLIENT_CAPABILITIES, initializationOptions: {} });
    this.capabilities = response.result.capabilities;
    this.send({ jsonrpc: "2.0", method: "initialized", params: {} });
  }

  /** Sends a request of this client, and returns its response. */
  async request(id: number, method: string, params: unknown, timeout = TIMEOUT): Promise<any> {
    const from = this.received.length;
    this.send({ jsonrpc: "2.0", id, method, params });
    const response = () => this.received.slice(from).find((message) => message.id === id && !("method" in message));
    await poll(() => response() !== undefined, timeout, `no response to ${method} of the quark client`);
    return response();
  }

  /** Sends one message of this client, in one datagram. */
  send(message: unknown) {
    const json = JSON.stringify(message);
    this.socket.send(Buffer.from(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`), this.sclangPort, "127.0.0.1");
  }

  close() {
    this.socket.close();
  }

  private read(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const end = this.buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(/Content-Length: *(\d+)/i.exec(this.buffer.subarray(0, end).toString())?.[1]);
      if (!Number.isInteger(length)) throw new Error(`a header without Content-Length: ${this.buffer.subarray(0, end)}`);
      if (this.buffer.length < end + 4 + length) return;
      const message: Message = JSON.parse(this.buffer.subarray(end + 4, end + 4 + length).toString());
      this.buffer = this.buffer.subarray(end + 4 + length);
      this.received.push(message);
      if (typeof message.method === "string" && message.id !== undefined) {
        const items = (message.params as { items?: unknown[] } | undefined)?.items ?? [];
        this.send({ jsonrpc: "2.0", id: message.id, result: items.map(() => null) });
      }
    }
  }
}

/** The OSC message `/lsp` with `message` as a blob, after its length in 4 bytes, as the Rust bridge sends it to sclang. */
function oscLspMessage(message: Buffer): Buffer {
  const padded = (message.length + 3) & ~3;
  const packet = Buffer.alloc(4 + 16 + padded);
  packet.writeUInt32BE(16 + padded, 0);
  packet.write("/lsp\0\0\0\0,b\0\0", 4, "latin1");
  packet.writeUInt32BE(message.length, 16);
  message.copy(packet, 20);
  return packet;
}

/** Waits until `condition` holds, for at most `timeout` ms. */
async function poll(condition: () => boolean, timeout: number, failure: string) {
  for (const deadline = Date.now() + timeout; !condition(); await sleep(5)) {
    if (Date.now() > deadline) throw new Error(failure);
  }
}

/** Starts sclang with the classes of the tests, on the UDP port `port`. */
export function spawnSclang(port: number, options: { args?: string[]; env?: { [key: string]: string | undefined }; ide?: string } = {}): ChildProcess {
  return spawn(SCLANG, ["-i", options.ide ?? "rpc", "-u", String(port), ...(options.args ?? []), "--include-path", FIXTURES], {
    env: { ...process.env, SCLANG_RPC_PORT: String(port), ...options.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
}

// With -i none, sclang reads stdin with readline, which runs a line at its newline. With an IDE
// name, it runs the code at a form feed, and a form feed clears the screen of readline.
function endOfCode(ide: string): string {
  return ide === "none" ? "\n" : "\f";
}

/** Asks hello every 250 ms, each time for 500 ms, until sclang answers. */
export async function waitForHello(client: SclangClient, timeout: number, post: () => string = () => ""): Promise<Info> {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      return await client.request("hello", undefined, { timeout: 500 });
    } catch (error) {
      if (Date.now() > deadline) throw new Error(`sclang did not answer hello within ${timeout} ms: ${error}\n${post()}`);
      await sleep(250);
    }
  }
}

/** Sends 0.exit to sclang, and kills it if it still runs after 2 s. */
export async function stopSclang(child: ChildProcess, ide = "rpc") {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.stdin?.write("0.exit" + endOfCode(ide));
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

export async function freeUdpPort(): Promise<number> {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "0.0.0.0");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  return port;
}
