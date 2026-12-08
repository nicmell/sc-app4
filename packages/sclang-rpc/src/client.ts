import { decodeScopePart, encodeRequest, LineDecoder } from "./codec.ts";
import type { AllMethods, AnyMethodName, ErrorCode, Json, Notification, ScopePage } from "./protocol.ts";
import type { Transport } from "./transport.ts";

export const NOT_CONNECTED = -32010;
export const TIMEOUT = -32011;
export const DISCONNECTED = -32012;

/** The error of a call: an error of sclang, or one of the client's own codes. */
export interface RpcFailure {
  code: ErrorCode | typeof NOT_CONNECTED | typeof TIMEOUT | typeof DISCONNECTED;
  message: string;
  data?: { class: string };
}

/** A failed call, with the code and the data of its RpcFailure. */
export class RpcError extends Error {
  readonly code: RpcFailure["code"];
  readonly data?: RpcFailure["data"];

  constructor(failure: RpcFailure) {
    super(failure.message);
    this.name = "RpcError";
    this.code = failure.code;
    this.data = failure.data;
  }
}

export interface CallOptions {
  /** Milliseconds to wait for the response. `Infinity` waits until the connection closes. */
  timeout?: number;
}

type Params<M extends AnyMethodName> = AllMethods[M]["params"];

/** The parameters and the options of `request`: the parameters are optional when the method has none it needs. */
export type CallArgs<M extends AnyMethodName> = undefined extends Params<M>
  ? [params?: Params<M>, options?: CallOptions]
  : [params: Params<M>, options?: CallOptions];

/** A notification of JSON, or `scope` for the pages of the scopes. */
export type NotificationMethod = Notification["method"] | "scope";

export type NotificationParams<N extends NotificationMethod> = N extends "scope"
  ? ScopePage
  : Extract<Notification, { method: N }>["params"];

interface Waiter {
  resolve(result: unknown): void;
  reject(error: RpcError): void;
  timer?: ReturnType<typeof setTimeout>;
}

type Message = { [key: string]: unknown };

/** A datagram that starts with "/" holds an OSC message, and one that starts with "{" holds JSON. */
const SLASH = 0x2f;

/** The newest page of a scope, while its parts arrive. */
interface Filling {
  page: number;
  numChannels: number;
  frames: number;
  data: Float32Array;
  received: number;
}

/** Calls the methods of the quark over a transport, and delivers its notifications. */
export class SclangClient {
  private readonly transport: Transport;
  private readonly timeout: number;
  private readonly decoder = new LineDecoder();
  private readonly pending = new Map<string, Waiter>();
  private readonly listeners = new Map<string, Set<(params: unknown) => void>>();
  private readonly strays = new Set<(message: Message) => void>();
  private readonly notifications = new Set<(method: string, params: unknown) => void>();
  private readonly filling = new Map<string, Filling>();
  private nextId = 1;

  /** `timeout` is the default of `request`, in milliseconds: 30 s. */
  constructor(transport: Transport, options: { timeout?: number } = {}) {
    this.transport = transport;
    this.timeout = options.timeout ?? 30_000;
    transport.onData((chunk) => {
      if (chunk[0] === SLASH) this.receivePart(chunk);
      else for (const line of this.decoder.push(chunk)) this.receive(line);
    });
    transport.onClose(() => this.failPending(DISCONNECTED, "the connection with sclang closed before the response"));
  }

  get closed(): boolean {
    return this.transport.closed;
  }

  /** Calls `method` and resolves with its result. */
  request<M extends AnyMethodName>(method: M, ...[params, options]: CallArgs<M>): Promise<AllMethods[M]["result"]> {
    const id = String(this.nextId++);
    const message: Message = { jsonrpc: "2.0", id, method };
    if (params !== undefined) message.params = params;
    const timeout = options?.timeout ?? this.timeout;
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve: resolve as (result: unknown) => void, reject };
      this.pending.set(id, waiter);
      if (Number.isFinite(timeout)) {
        waiter.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new RpcError({ code: TIMEOUT, message: `no response from sclang within ${timeout / 1000} s` }));
        }, timeout);
      }
      try {
        this.send(message);
      } catch (error) {
        this.take(id);
        reject(error);
      }
    });
  }

  /** Sends `method` without waiting: a notification gets no response. */
  notify(method: string, params?: Json): void {
    const message: Message = { jsonrpc: "2.0", method };
    if (params !== undefined) message.params = params;
    this.send(message);
  }

  /** Adds a listener of the notification `method`, and returns the function that removes it. */
  on<N extends NotificationMethod>(method: N, listener: (params: NotificationParams<N>) => void): () => void {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    const added = listener as (params: unknown) => void;
    set.add(added);
    return () => set.delete(added);
  }

  /** Adds a listener of every notification of JSON, and returns the function that removes it. */
  onNotification(listener: (method: string, params: unknown) => void): () => void {
    this.notifications.add(listener);
    return () => this.notifications.delete(listener);
  }

  /** Adds a listener of the responses that answer no waiting request, such as the error of a request without an id. */
  onStray(listener: (message: Message) => void): () => void {
    this.strays.add(listener);
    return () => this.strays.delete(listener);
  }

  close() {
    this.transport.close();
  }

  private send(message: Message) {
    if (this.transport.closed) throw new RpcError({ code: NOT_CONNECTED, message: "the bridge with sclang is not connected" });
    try {
      this.transport.send(encodeRequest(JSON.stringify(message)));
    } catch (error) {
      throw new RpcError({ code: DISCONNECTED, message: `cannot write to sclang: ${error}` });
    }
  }

  private receive(line: string) {
    const message = parse(line);
    if (!message) return;
    if ("id" in message) {
      const waiter = typeof message.id === "string" ? this.take(message.id) : undefined;
      if (!waiter) {
        for (const listener of [...this.strays]) listener(message);
      } else if ("error" in message) {
        waiter.reject(new RpcError(failure(message.error)));
      } else {
        waiter.resolve(message.result ?? null);
      }
    } else if (typeof message.method === "string") {
      const params = message.params ?? null;
      if (message.method === "unreachable") this.failPending(NOT_CONNECTED, (params as { message?: string } | null)?.message ?? "sclang is unreachable");
      for (const listener of [...this.notifications]) listener(message.method, params);
      for (const listener of [...(this.listeners.get(message.method) ?? [])]) listener(params);
    }
  }

  /** Joins the parts of a page of a scope, and gives the whole page to the listeners of `scope`. */
  private receivePart(bytes: Uint8Array) {
    const part = decodeScopePart(bytes);
    if (!part) return;
    let page = this.filling.get(part.scope);
    if (page && part.page < page.page) return;
    if (!page || part.page > page.page) {
      const data = new Float32Array(part.numChannels * part.frames);
      page = { page: part.page, numChannels: part.numChannels, frames: part.frames, data, received: 0 };
      this.filling.set(part.scope, page);
    }
    if (page.received >= page.data.length || part.offset < 0 || part.offset + part.data.length > page.data.length) return;
    page.data.set(part.data, part.offset);
    page.received += part.data.length;
    if (page.received < page.data.length) return;
    const whole: ScopePage = { scope: part.scope, page: page.page, numChannels: page.numChannels, frames: page.frames, data: page.data };
    for (const listener of [...(this.listeners.get("scope") ?? [])]) listener(whole);
  }

  private take(id: string): Waiter | undefined {
    const waiter = this.pending.get(id);
    this.pending.delete(id);
    clearTimeout(waiter?.timer);
    return waiter;
  }

  private failPending(code: typeof NOT_CONNECTED | typeof DISCONNECTED, message: string) {
    for (const id of [...this.pending.keys()]) {
      this.take(id)?.reject(new RpcError({ code, message }));
    }
  }
}

function parse(line: string): Message | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Message) : undefined;
  } catch {
    return undefined;
  }
}

function failure(error: unknown): RpcFailure {
  const value = error as Partial<RpcFailure> | null;
  if (typeof value?.code === "number" && typeof value.message === "string") return value as RpcFailure;
  return { code: -32000, message: JSON.stringify(error) };
}
