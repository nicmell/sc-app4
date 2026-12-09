import { decodeOsc, encodeRequest } from "./codec.ts";

import type { OscArgument } from "./codec.ts";
import type {
  AllMethods,
  AnyMethodName,
  ApiCall,
  ErrorCode,
  Json,
  Notification,
} from "./protocol.ts";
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
export type CallArgs<M extends AnyMethodName> =
  undefined extends Params<M>
    ? [params?: Params<M>, options?: CallOptions]
    : [params: Params<M>, options?: CallOptions];

export type NotificationMethod = Notification["method"];

export type NotificationParams<N extends NotificationMethod> = Extract<
  Notification,
  { method: N }
>["params"];

interface Waiter {
  resolve: (result: unknown) => void;
  reject: (error: RpcError) => void;
  timer?: ReturnType<typeof setTimeout>;
}

interface Message {
  [key: string]: unknown;
}

/** Calls the methods of the quark over a transport, and delivers its notifications. */
export class SclangClient {
  private readonly transport: Transport;
  private readonly timeout: number;
  private readonly pending = new Map<string, Waiter>();
  private readonly listeners = new Map<
    string,
    Set<(params: unknown) => void>
  >();
  private readonly strays = new Set<(message: Message) => void>();
  private readonly notifications = new Set<
    (method: string, params: unknown) => void
  >();
  private readonly oscListeners = new Map<
    string,
    Set<(args: OscArgument[]) => void>
  >();
  private nextId = 1;

  /** `timeout` is the default of `request`, in milliseconds: 30 s. */
  constructor(
    transport: Transport,
    options: { timeout?: number | undefined } = {},
  ) {
    this.transport = transport;
    this.timeout = options.timeout ?? 30_000;
    transport.onData((datagram) => {
      const message = decodeOsc(datagram);
      if (!message) {
        return;
      }
      if (message.address !== "/rpc") {
        for (const listener of [
          ...(this.oscListeners.get(message.address) ?? []),
        ]) {
          listener(message.args);
        }
      } else if (typeof message.args[0] === "string") {
        this.receive(message.args[0]);
      }
    });
    transport.onClose(() => {
      this.failPending(
        DISCONNECTED,
        "the connection with sclang closed before the response",
      );
    });
  }

  get closed(): boolean {
    return this.transport.closed;
  }

  /** Calls `method` and resolves with its result. */
  request<M extends AnyMethodName>(
    method: M,
    ...[params, options]: CallArgs<M>
  ): Promise<AllMethods[M]["result"]> {
    return this.invoke(method, params, options) as Promise<
      AllMethods[M]["result"]
    >;
  }

  /** Calls a method of the API registry that protocol.ts does not list, such as one that a plugin adds. */
  call(
    method: ApiCall["method"],
    params?: ApiCall["params"],
    options?: CallOptions,
  ): Promise<Json> {
    return this.invoke(method, params, options) as Promise<Json>;
  }

  /** Sends `method` without waiting: a notification gets no response. */
  notify(method: string, params?: Json): void {
    const message: Message = { jsonrpc: "2.0", method };
    if (params !== undefined) {
      message["params"] = params;
    }
    this.send(message);
  }

  /** Adds a listener of the notification `method`, and returns the function that removes it. */
  on<N extends NotificationMethod>(
    method: N,
    listener: (params: NotificationParams<N>) => void,
  ): () => void {
    let set = this.listeners.get(method);
    if (!set) {
      this.listeners.set(method, (set = new Set()));
    }
    const added = listener as (params: unknown) => void;
    set.add(added);
    return () => set.delete(added);
  }

  /** Adds a listener of the OSC messages of `address`, such as those of a plugin, and returns the function that removes it. */
  onOsc(address: string, listener: (args: OscArgument[]) => void): () => void {
    let set = this.oscListeners.get(address);
    if (!set) {
      this.oscListeners.set(address, (set = new Set()));
    }
    set.add(listener);
    return () => set.delete(listener);
  }

  /** Adds a listener of every notification, and returns the function that removes it. */
  onNotification(
    listener: (method: string, params: unknown) => void,
  ): () => void {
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

  private invoke(
    method: string,
    params: unknown,
    options: CallOptions | undefined,
  ): Promise<unknown> {
    const id = String(this.nextId++);
    const message: Message = { jsonrpc: "2.0", id, method };
    if (params !== undefined) {
      message["params"] = params;
    }
    const timeout = options?.timeout ?? this.timeout;
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
      };
      this.pending.set(id, waiter);
      if (Number.isFinite(timeout)) {
        waiter.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(
            new RpcError({
              code: TIMEOUT,
              message: `no response from sclang within ${timeout / 1000} s`,
            }),
          );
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

  private send(message: Message) {
    if (this.transport.closed) {
      throw new RpcError({
        code: NOT_CONNECTED,
        message: "the bridge with sclang is not connected",
      });
    }
    try {
      this.transport.send(encodeRequest(JSON.stringify(message)));
    } catch (error) {
      throw new RpcError({
        code: DISCONNECTED,
        message: `cannot write to sclang: ${error}`,
      });
    }
  }

  private receive(json: string) {
    const message = parse(json);
    if (!message) {
      return;
    }
    if ("id" in message) {
      const waiter =
        typeof message["id"] === "string"
          ? this.take(message["id"])
          : undefined;
      if (!waiter) {
        for (const listener of [...this.strays]) {
          listener(message);
        }
      } else if ("error" in message) {
        waiter.reject(new RpcError(failure(message["error"])));
      } else {
        waiter.resolve(message["result"] ?? null);
      }
    } else if (typeof message["method"] === "string") {
      const params = message["params"] ?? null;
      if (message["method"] === "unreachable") {
        this.failPending(
          NOT_CONNECTED,
          (params as { message?: string } | null)?.message ??
            "sclang is unreachable",
        );
      }
      for (const listener of [...this.notifications]) {
        listener(message["method"], params);
      }
      for (const listener of [
        ...(this.listeners.get(message["method"]) ?? []),
      ]) {
        listener(params);
      }
    }
  }

  private take(id: string): Waiter | undefined {
    const waiter = this.pending.get(id);
    this.pending.delete(id);
    clearTimeout(waiter?.timer);
    return waiter;
  }

  private failPending(
    code: typeof NOT_CONNECTED | typeof DISCONNECTED,
    message: string,
  ) {
    for (const id of [...this.pending.keys()]) {
      this.take(id)?.reject(new RpcError({ code, message }));
    }
  }
}

function parse(json: string): Message | undefined {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Message)
      : undefined;
  } catch {
    return undefined;
  }
}

function failure(error: unknown): RpcFailure {
  const value = error as Partial<RpcFailure> | null;
  if (typeof value?.code === "number" && typeof value.message === "string") {
    return value as RpcFailure;
  }
  return { code: -32000, message: JSON.stringify(error) };
}
