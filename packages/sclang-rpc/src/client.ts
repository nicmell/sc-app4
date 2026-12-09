import { decodeOsc, encodeRequest } from "./codec.ts";
import {
  isErrorCode,
  isJsonObject,
  isNotificationMethod,
  isRecord,
  notificationGuards,
  resultGuards,
} from "./guards.ts";
import { Listeners } from "./listeners.ts";

import type { OscArgument } from "./codec.ts";
import type { Guard } from "./guards.ts";
import type {
  AllMethods,
  AnyMethodName,
  ApiCall,
  ErrorCode,
  Json,
  JsonObject,
  NotificationMethod,
  NotificationParams,
} from "./protocol.ts";
import type { Transport } from "./transport.ts";

export type { NotificationMethod, NotificationParams } from "./protocol.ts";

export const NOT_CONNECTED = -32010;
export const TIMEOUT = -32011;
export const DISCONNECTED = -32012;
export const INVALID_RESPONSE = -32013;

/** The error of a call: an error of sclang, or one of the client's own codes. */
export interface RpcFailure {
  code:
    | ErrorCode
    | typeof NOT_CONNECTED
    | typeof TIMEOUT
    | typeof DISCONNECTED
    | typeof INVALID_RESPONSE;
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

interface Waiter {
  resolve: (result: Json) => void;
  reject: (error: RpcError) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** Calls the methods of the quark over a transport, and delivers its notifications. */
export class SclangClient {
  private readonly transport: Transport;
  private readonly timeout: number;
  private readonly pending = new Map<string, Waiter>();
  private readonly listeners: {
    [N in NotificationMethod]: Listeners<NotificationParams<N>>;
  } = {
    evalResult: new Listeners(),
    changed: new Listeners(),
    envChanged: new Listeners(),
    lsp: new Listeners(),
    unreachable: new Listeners(),
  };
  /** Gives the params of each notification to its listeners, if they match its type in protocol.ts. */
  private readonly dispatchers: {
    [N in NotificationMethod]: (params: unknown) => void;
  } = {
    evalResult: dispatcher(
      notificationGuards.evalResult,
      this.listeners.evalResult,
    ),
    changed: dispatcher(notificationGuards.changed, this.listeners.changed),
    envChanged: dispatcher(
      notificationGuards.envChanged,
      this.listeners.envChanged,
    ),
    lsp: dispatcher(notificationGuards.lsp, this.listeners.lsp),
    unreachable: dispatcher(
      notificationGuards.unreachable,
      this.listeners.unreachable,
    ),
  };
  private readonly strays = new Listeners<JsonObject>();
  private readonly notifications = new Listeners<{
    method: string;
    params: Json;
  }>();
  private readonly oscListeners = new Map<string, Listeners<OscArgument[]>>();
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
        this.oscListeners.get(message.address)?.emit(message.args);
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

  /**
   * Calls `method` and resolves with its result. A result that does not match its type in protocol.ts rejects with
   * INVALID_RESPONSE.
   */
  async request<M extends AnyMethodName>(
    method: M,
    ...[params, options]: CallArgs<M>
  ): Promise<AllMethods[M]["result"]> {
    const result = await this.invoke(method, params, options);
    const guard: Guard<AllMethods[M]["result"]> = resultGuards[method];
    if (!guard(result)) {
      throw new RpcError({
        code: INVALID_RESPONSE,
        message: `the result of ${method} does not match protocol.ts: ${JSON.stringify(result).slice(0, 200)}`,
      });
    }
    return result;
  }

  /**
   * Calls `method` with no check of protocol.ts, such as a method that a plugin adds to the API registry, and resolves
   * with its result as JSON.
   */
  async call(
    method: string,
    params?: ApiCall["params"],
    options?: CallOptions,
  ): Promise<Json> {
    return await this.invoke(method, params, options);
  }

  /** Sends `method` without waiting: a notification gets no response. */
  notify(method: string, params?: Json): void {
    this.send(
      params === undefined
        ? { jsonrpc: "2.0", method }
        : { jsonrpc: "2.0", method, params },
    );
  }

  /** Adds a listener of the notification `method`, and returns the function that removes it. */
  on<N extends NotificationMethod>(
    method: N,
    listener: (params: NotificationParams<N>) => void,
  ): () => void {
    const listeners: Listeners<NotificationParams<N>> = this.listeners[method];
    return listeners.add(listener);
  }

  /** Adds a listener of the OSC messages of `address`, such as those of a plugin, and returns the function that removes it. */
  onOsc(address: string, listener: (args: OscArgument[]) => void): () => void {
    let listeners = this.oscListeners.get(address);
    if (!listeners) {
      listeners = new Listeners();
      this.oscListeners.set(address, listeners);
    }
    return listeners.add(listener);
  }

  /** Adds a listener of every notification, and returns the function that removes it. */
  onNotification(listener: (method: string, params: Json) => void): () => void {
    return this.notifications.add(({ method, params }) => {
      listener(method, params);
    });
  }

  /** Adds a listener of the responses that answer no waiting request, such as the error of a request without an id. */
  onStray(listener: (message: JsonObject) => void): () => void {
    return this.strays.add(listener);
  }

  close(): void {
    this.transport.close();
  }

  private async invoke(
    method: string,
    params: unknown,
    options: CallOptions | undefined,
  ): Promise<Json> {
    const id = String(this.nextId++);
    const timeout = options?.timeout ?? this.timeout;
    return await new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, reject };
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
        this.send(
          params === undefined
            ? { jsonrpc: "2.0", id, method }
            : { jsonrpc: "2.0", id, method, params },
        );
      } catch (error) {
        this.take(id);
        reject(
          error instanceof RpcError
            ? error
            : new RpcError({ code: DISCONNECTED, message: String(error) }),
        );
      }
    });
  }

  private send(message: Record<string, unknown>) {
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
        message: `cannot write to sclang: ${String(error)}`,
      });
    }
  }

  private receive(json: string) {
    const message = parse(json);
    if (!message) {
      return;
    }
    if ("id" in message) {
      const id = message["id"];
      const waiter = typeof id === "string" ? this.take(id) : undefined;
      if (!waiter) {
        this.strays.emit(message);
      } else if ("error" in message) {
        waiter.reject(new RpcError(failureOf(message["error"])));
      } else {
        waiter.resolve(message["result"] ?? null);
      }
      return;
    }
    const method = message["method"];
    if (typeof method !== "string") {
      return;
    }
    const params = message["params"] ?? null;
    if (method === "unreachable") {
      this.failPending(
        NOT_CONNECTED,
        notificationGuards.unreachable(params)
          ? params.message
          : "sclang is unreachable",
      );
    }
    this.notifications.emit({ method, params });
    if (isNotificationMethod(method)) {
      this.dispatchers[method](params);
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
    const waiters = Array.from(this.pending.values());
    this.pending.clear();
    for (const waiter of waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new RpcError({ code, message }));
    }
  }
}

/** A function that gives each value of the type of `guard` to `listeners`, and drops the others. */
function dispatcher<T>(
  guard: Guard<T>,
  listeners: Listeners<T>,
): (value: unknown) => void {
  return (value) => {
    if (guard(value)) {
      listeners.emit(value);
    }
  };
}

/** The JSON object of `json`, or undefined for anything else. */
function parse(json: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(json);
    return isJsonObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The RpcFailure of the error of a response, or -32000 with its JSON for an error that does not fit. */
function failureOf(error: Json | undefined): RpcFailure {
  if (
    isRecord(error) &&
    isErrorCode(error["code"]) &&
    typeof error["message"] === "string"
  ) {
    const data = error["data"];
    return isRecord(data) && typeof data["class"] === "string"
      ? {
          code: error["code"],
          message: error["message"],
          data: { class: data["class"] },
        }
      : { code: error["code"], message: error["message"] };
  }
  return { code: -32000, message: JSON.stringify(error ?? null) };
}
