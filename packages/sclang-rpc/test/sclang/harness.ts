// The bench of the tests that run the real sclang: each test starts its own sclang on a free UDP
// port, and talks to it over UDP. The messages of each test go to .protocol-check/<test>.ts, which
// `npm run test:sclang` type-checks against src/protocol.ts.
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  DISCONNECTED,
  NOT_CONNECTED,
  RpcError,
  SclangClient,
  TIMEOUT as CLIENT_TIMEOUT,
} from "../../src/client.ts";
import { encodeRequest } from "../../src/codec.ts";
import { errorMessage } from "../../src/error-message.ts";
import {
  isRecord,
  notificationGuards,
  resultGuards,
} from "../../src/guards.ts";
import { Listeners } from "../../src/listeners.ts";
import { PART_BYTES, splitUtf8 } from "../../src/lsp.ts";
import { connectUdp, udpTransport } from "../../src/node.ts";

import type { Guard } from "../../src/guards.ts";
import type {
  AllMethods,
  AnyMethodName,
  ApiCall,
  Info,
  Json,
  JsonObject,
  NotificationMethod,
  NotificationParams,
  ObjectRef,
  Scalar,
} from "../../src/protocol.ts";
import type { Transport } from "../../src/transport.ts";
import type { ChildProcess } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures");
const CHECK_DIR = path.join(HERE, "..", ".protocol-check");
const SCLANG =
  process.env["SCLANG"] ??
  "/Applications/SuperCollider.app/Contents/MacOS/sclang";

export const TIMEOUT = 10_000;
export const QUARK = path.resolve(HERE, "../../../../quarks/RPC");

type Event =
  | { kind: "notification"; method: string; params: unknown }
  | { kind: "exited"; code: number | null };

interface Message {
  [key: string]: unknown;
}

/** A response of the language server. */
export interface LspResponse {
  readonly id: number;
  readonly result?: unknown;
}

/** Whether `message` is the response of the language server to the request `id`. */
export function isLspResponse(
  message: unknown,
  id: number,
): message is LspResponse {
  return isRecord(message) && message["id"] === id && !("method" in message);
}

export interface LaunchOptions {
  /** A language configuration for -l, in YAML. */
  yaml?: string;
  /** Variables for the environment of sclang, over those of the session. An undefined value removes the variable. */
  env?: { [key: string]: string | undefined };
  /** The IDE name of -i: rpc by default. */
  ide?: string;
}

/** One sclang and the client of the test. */
export class Session {
  readonly name: string;
  readonly ide: string;
  readonly udpPort: number;
  /** The client of the test, on its own UDP socket. */
  readonly client: SclangClient;
  /** The first answer to hello. */
  info!: Info;
  post = "";
  private readonly child: ChildProcess;
  private readonly transport: Transport;
  private readonly events: Event[] = [];
  private cursor = 0;
  private readonly strays: JsonObject[] = [];
  private readonly wakers = new Listeners<undefined>();
  private readonly lines: string[] = [];

  /** Starts sclang with the classes of the tests, and waits until it answers hello. */
  static async start(
    name: string,
    options: LaunchOptions = {},
  ): Promise<Session> {
    const udpPort = await freeUdpPort();
    const transport = udpTransport(await connectUdp("127.0.0.1", udpPort));
    const session = new Session(name, udpPort, transport, options);
    session.info = await session.answered();
    return session;
  }

  private constructor(
    name: string,
    udpPort: number,
    transport: Transport,
    options: LaunchOptions,
  ) {
    this.name = name;
    this.udpPort = udpPort;
    const args: string[] = [];
    if (options.yaml !== undefined) {
      const folder = mkdtempSync(path.join(os.tmpdir(), "sclang-rpc-"));
      const config = path.join(folder, `${name}.yaml`);
      writeFileSync(config, options.yaml);
      args.push("-l", config);
    }
    this.ide = options.ide ?? "rpc";
    this.child = spawnSclang(udpPort, {
      args,
      env: options.env,
      ide: this.ide,
    });
    const decoder = new TextDecoder();
    const output = (chunk: Buffer) => {
      this.post += decoder.decode(chunk, { stream: true });
      this.wake();
    };
    this.child.stdout?.on("data", output);
    this.child.stderr?.on("data", output);
    this.child.on("exit", (code) => {
      this.push({ kind: "exited", code });
    });
    this.transport = transport;
    this.client = new SclangClient(transport, { timeout: TIMEOUT });
    this.client.onNotification((method, params) => {
      this.record(
        `${JSON.stringify({ jsonrpc: "2.0", method, params })} satisfies Notification`,
      );
      this.push({ kind: "notification", method, params });
    });
    this.client.onStray((message) => {
      this.strays.push(message);
      this.wake();
    });
  }

  get pid(): number {
    return this.child.pid ?? -1;
  }

  /** Writes `code` to the stdin of sclang, which evaluates it and posts the result. */
  stdin(code: string): void {
    this.child.stdin?.write(code + endOfCode(this.ide));
  }

  /** The params of the next notification `method`, which must match protocol.ts. */
  async notification<N extends NotificationMethod>(
    method: N,
    timeout = TIMEOUT,
  ): Promise<NotificationParams<N>> {
    const guard: Guard<NotificationParams<N>> = notificationGuards[method];
    const deadline = Date.now() + timeout;
    for (;;) {
      const event = await this.nextEvent(deadline);
      if (!event) {
        throw new Error(
          `no ${method} notification within ${timeout} ms:\n${this.post.slice(-2000)}`,
        );
      }
      if (event.kind === "notification" && event.method === method) {
        if (!guard(event.params)) {
          throw new Error(
            `the params of ${method} do not match protocol.ts: ${JSON.stringify(event.params)}`,
          );
        }
        return event.params;
      }
      if (event.kind === "exited") {
        throw new Error(
          `sclang exited with code ${String(event.code)}:\n${this.post.slice(-2000)}`,
        );
      }
    }
  }

  /** Fails if the notification `method` arrives within `timeout`. */
  async noNotification(method: string, timeout: number): Promise<void> {
    const deadline = Date.now() + timeout;
    for (
      let event = await this.nextEvent(deadline);
      event;
      event = await this.nextEvent(deadline)
    ) {
      if (event.kind === "notification" && event.method === method) {
        throw new Error(
          `unexpected ${method}: ${JSON.stringify(event.params)}`,
        );
      }
    }
  }

  /** Asks hello until sclang answers, and returns its answer. */
  async answered(timeout = 60_000): Promise<Info> {
    return await waitForHello(this.client, timeout, () =>
      this.post.slice(-2000),
    );
  }

  /** Waits until sclang exits. */
  async exited(timeout = TIMEOUT): Promise<void> {
    const deadline = Date.now() + timeout;
    for (
      let event = await this.nextEvent(deadline);
      event;
      event = await this.nextEvent(deadline)
    ) {
      if (event.kind === "exited") {
        return;
      }
    }
    throw new Error(`sclang still runs after ${timeout} ms`);
  }

  /** Waits until the post shows `text` after the character `from`. */
  async postContaining(
    text: string,
    timeout = TIMEOUT,
    from = 0,
  ): Promise<void> {
    await this.until(
      () => this.post.includes(text, from),
      timeout,
      () => `the post never showed ${JSON.stringify(text)}:\n${this.post}`,
    );
  }

  /** Calls `method` with `params`, whose request protocol.ts must accept, or reject with `check: "invalid"`. */
  async call(
    method: string,
    params?: ApiCall["params"],
    options: { timeout?: number; check?: "valid" | "invalid" } = {},
  ): Promise<{ result: Json } | { error: RpcError }> {
    const request: Message = { jsonrpc: "2.0", id: "1", method };
    if (params !== undefined) {
      request["params"] = params;
    }
    let response: Message;
    let outcome: { result: Json } | { error: RpcError };
    try {
      const result = await this.anyRequest(
        method,
        params,
        options.timeout ?? TIMEOUT,
      );
      response = { jsonrpc: "2.0", id: "1", result: result ?? null };
      outcome = { result };
    } catch (error) {
      if (!(error instanceof RpcError)) {
        throw error;
      }
      const failure = {
        code: error.code,
        message: error.message,
        ...(error.data ? { data: error.data } : {}),
      };
      if (
        ([NOT_CONNECTED, CLIENT_TIMEOUT, DISCONNECTED] as number[]).includes(
          error.code,
        )
      ) {
        this.record(`${JSON.stringify(failure)} satisfies RpcFailure`);
        return { error };
      }
      response = { jsonrpc: "2.0", id: "1", error: failure };
      outcome = { error };
    }
    const exchange = `{ request: ${JSON.stringify(request)}, response: ${JSON.stringify(response)} } satisfies Exchange<${JSON.stringify(method)}>`;
    this.record(
      options.check === "invalid"
        ? `// @ts-expect-error: protocol.ts rejects these params\n  ${exchange}`
        : exchange,
    );
    return outcome;
  }

  /** The result of `method`, which must succeed and match protocol.ts. */
  async ok<M extends AnyMethodName>(
    method: M,
    params?: ApiCall["params"],
  ): Promise<AllMethods[M]["result"]> {
    const outcome = await this.call(method, params);
    if ("error" in outcome) {
      throw new Error(
        `${method} ${JSON.stringify(params)} failed: ${outcome.error.code} ${outcome.error.message}`,
      );
    }
    const guard: Guard<AllMethods[M]["result"]> = resultGuards[method];
    if (!guard(outcome.result)) {
      throw new Error(
        `the result of ${method} does not match protocol.ts: ${JSON.stringify(outcome.result)}`,
      );
    }
    return outcome.result;
  }

  async err(
    method: string,
    params?: ApiCall["params"],
    check: "valid" | "invalid" = "valid",
  ): Promise<RpcError> {
    const outcome = await this.call(method, params, { check });
    if (!("error" in outcome)) {
      throw new Error(`${method} ${JSON.stringify(params)} should fail`);
    }
    return outcome.error;
  }

  /** The code of the error of `method`, which must fail as `err` checks. */
  async errorCode(
    method: string,
    params?: ApiCall["params"],
    check: "valid" | "invalid" = "valid",
  ): Promise<number> {
    const { code } = await this.err(method, params, check);
    return code;
  }

  /** The description of the result of `code`. */
  async eval(code: string): Promise<ObjectRef> {
    const { ref } = await this.ok("eval", { code });
    return ref;
  }

  /** The value of the result of `code`: a scalar, or undefined for any other object. */
  async value(code: string): Promise<Scalar | undefined> {
    const { value } = await this.eval(code);
    return value;
  }

  /** Calls a method that protocol.ts does not know, and records only the response. */
  async callUnknown(method: string): Promise<RpcError> {
    try {
      await this.anyRequest(method, undefined, TIMEOUT);
    } catch (error) {
      if (!(error instanceof RpcError)) {
        throw error;
      }
      this.record(
        `${JSON.stringify({ jsonrpc: "2.0", id: "1", error: { code: error.code, message: error.message } })} satisfies Failure`,
      );
      return error;
    }
    throw new Error(`${method} should fail`);
  }

  /** Sends `json` as it is, and returns the next response that answers no request. */
  async raw(json: string, timeout: number): Promise<JsonObject | undefined> {
    const seen = this.strays.length;
    this.transport.send(encodeRequest(json));
    try {
      await this.until(
        () => this.strays.length > seen,
        timeout,
        () => "no response",
      );
    } catch {
      return undefined;
    }
    const response = this.strays[seen];
    this.record(`${JSON.stringify(response)} satisfies Failure`);
    return response;
  }

  /** Sends one LSP message to the language server with lsp.message, in parts if it is long. */
  async lspSend(message: unknown): Promise<void> {
    const parts = splitUtf8(JSON.stringify(message), PART_BYTES);
    for (const [index, part] of parts.entries()) {
      await this.ok(
        "lsp.message",
        index < parts.length - 1
          ? { message: part, more: true }
          : { message: part },
      );
    }
  }

  /** Sends an LSP request and returns its response. With `resultType`, the recorded response must satisfy that type of vscode-languageserver-protocol. */
  async lspRequest(
    id: number,
    method: string,
    params: unknown,
    resultType?: string,
  ): Promise<LspResponse> {
    await this.lspSend({ jsonrpc: "2.0", id, method, params });
    const deadline = Date.now() + TIMEOUT;
    let text = "";
    for (;;) {
      const part = await this.notification("lsp", deadline - Date.now());
      text += part.message;
      if (part.more === true) {
        continue;
      }
      const message: unknown = JSON.parse(text);
      text = "";
      if (isLspResponse(message, id)) {
        if (resultType !== undefined) {
          this.record(
            `${JSON.stringify(message)} satisfies LspResponse<${resultType}>`,
          );
        }
        return message;
      }
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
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
    this.client.close();
    await stopSclang(this.child, this.ide);
  }

  private async anyRequest(
    method: string,
    params: ApiCall["params"] | undefined,
    timeout: number,
  ): Promise<Json> {
    return await this.client.call(method, params, { timeout });
  }

  private record(line: string) {
    this.lines.push(line);
  }

  private push(event: Event) {
    this.events.push(event);
    this.wake();
  }

  private wake() {
    this.wakers.emit(undefined);
  }

  private async nextEvent(deadline: number): Promise<Event | undefined> {
    await this.until(
      () => this.cursor < this.events.length,
      deadline - Date.now(),
      () => "",
    ).catch(() => {
      // The deadline passed: there is no next event.
    });
    return this.cursor < this.events.length
      ? this.events[this.cursor++]
      : undefined;
  }

  private async until(
    condition: () => boolean,
    timeout: number,
    describe: () => string,
  ): Promise<void> {
    if (condition()) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const stopWaiting = this.wakers.add(() => {
        if (condition()) {
          clearTimeout(timer);
          stopWaiting();
          resolve();
        }
      });
      const timer = setTimeout(
        () => {
          stopWaiting();
          reject(new Error(describe()));
        },
        Math.max(0, timeout),
      );
    });
  }
}

/** Starts sclang with the classes of the tests, on the UDP port `port`. */
export function spawnSclang(
  port: number,
  options: {
    args?: string[];
    env?: { [key: string]: string | undefined } | undefined;
    ide?: string;
  } = {},
): ChildProcess {
  return spawn(
    SCLANG,
    [
      "-i",
      options.ide ?? "rpc",
      "-u",
      String(port),
      ...(options.args ?? []),
      "--include-path",
      FIXTURES,
    ],
    {
      env: { ...process.env, SCLANG_RPC_PORT: String(port), ...options.env },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
}

// With -i none, sclang reads stdin with readline, which runs a line at its newline. With an IDE
// name, it runs the code at a form feed, and a form feed clears the screen of readline.
function endOfCode(ide: string): string {
  return ide === "none" ? "\n" : "\f";
}

/** Asks hello every 250 ms, each time for 500 ms, until sclang answers. */
export async function waitForHello(
  client: SclangClient,
  timeout: number,
  post: () => string = () => "",
): Promise<Info> {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      return await client.request("hello", undefined, { timeout: 500 });
    } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(
          `sclang did not answer hello within ${timeout} ms: ${errorMessage(error)}\n${post()}`,
          { cause: error },
        );
      }
      await sleep(250);
    }
  }
}

/** Sends 0.exit to sclang, and kills it if it still runs after 2 s. */
export async function stopSclang(
  child: ChildProcess,
  ide = "rpc",
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = once(child, "exit");
  child.stdin?.write(`0.exit${endOfCode(ide)}`);
  const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
  await exited;
  clearTimeout(timer);
}

/** The handle of `reference`, which must have one. */
export function handle(reference: ObjectRef): number {
  if (typeof reference.handle !== "number") {
    throw new TypeError(`no handle in ${JSON.stringify(reference)}`);
  }
  return reference.handle;
}

export async function sleep(ms: number): Promise<void> {
  await delay(ms);
}

export async function freeUdpPort(): Promise<number> {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "0.0.0.0");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  return port;
}
