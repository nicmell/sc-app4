import { NOT_CONNECTED, RpcError } from "./client.ts";

import type {
  CallArgs,
  CallOptions,
  NotificationMethod,
  NotificationParams,
  SclangClient,
} from "./client.ts";
import type { OscArgument } from "./codec.ts";
import type { Connection } from "./connection.ts";
import type { AllMethods, AnyMethodName, ApiCall, Json } from "./protocol.ts";

/** The methods that a service may call: all but `hello`, which only the connection sends. */
export type ServiceMethod = Exclude<AnyMethodName, "hello">;

/** A connection to sclang as one of its users sees it, such as a plugin of sc-app. */
export interface SclangService {
  /** Calls `method` like `SclangClient.request`. `hello` and `release` with `all` reject with -32600. */
  request: <M extends ServiceMethod>(
    method: M,
    ...args: CallArgs<M>
  ) => Promise<AllMethods[M]["result"]>;
  /** Calls a method of the API registry like `SclangClient.call`. A method of the namespace `rpc` rejects with -32600. */
  call: (
    method: ApiCall["method"],
    params?: ApiCall["params"],
    options?: CallOptions,
  ) => Promise<Json>;
  /** Adds a listener of the notification `method`, and returns the function that removes it. */
  on: <N extends NotificationMethod>(
    method: N,
    listener: (params: NotificationParams<N>) => void,
  ) => () => void;
  /** Adds a listener of the OSC messages of `address`, and returns the function that removes it. */
  onOsc: (
    address: string,
    listener: (args: OscArgument[]) => void,
  ) => () => void;
  /** Calls `listener` with true while sclang answers, now and at every change; returns the function that removes it. */
  onReady: (listener: (ready: boolean) => void) => () => void;
}

/** The SclangService of one user, with the cleanup of what that user left in sclang. */
export interface ScopedSclangService extends SclangService {
  /** Unsubscribes the subscriptions of its user, releases its handles, and stops following the connection. */
  dispose: () => Promise<void>;
}

/** A listener on the client of now, which moves to each new client. */
interface Listener {
  listen: (client: SclangClient) => () => void;
  off?: (() => void) | undefined;
}

/** Collects the handle of every object description in `value`. */
function collectHandles(value: unknown, handles: Set<number>) {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectHandles(item, handles);
    }
  } else if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (
      typeof record["class"] === "string" &&
      typeof record["handle"] === "number"
    ) {
      handles.add(record["handle"]);
    }
    for (const item of Object.values(record)) {
      collectHandles(item, handles);
    }
  }
}

/**
 * A SclangService over `connection`, for one of its users. `hello` would release the handles and stop the
 * subscriptions of every user, and so would `release` with `all`.
 */
export function createSclangService(
  connection: Connection,
): ScopedSclangService {
  const handles = new Set<number>();
  const subscriptions = new Set<string>();
  const readyListeners = new Set<(ready: boolean) => void>();
  const listeners = new Set<Listener>();
  let client: SclangClient | undefined;

  const attach = (entry: Listener) => {
    entry.off = client && entry.listen(client);
  };

  const follow = (entry: Listener) => {
    listeners.add(entry);
    attach(entry);
    return () => {
      entry.off?.();
      listeners.delete(entry);
    };
  };

  const stopFollowing = connection.onClient((next) => {
    if (next === client) {
      return;
    }
    for (const entry of listeners) {
      entry.off?.();
    }
    client = next;
    // The new client said hello, which dropped every handle and subscription in sclang.
    handles.clear();
    subscriptions.clear();
    for (const entry of listeners) {
      attach(entry);
    }
    for (const listener of [...readyListeners]) {
      listener(next !== undefined);
    }
  });

  async function request(
    method: string,
    params?: unknown,
    options?: CallOptions,
  ): Promise<unknown> {
    if (method === "hello") {
      throw new RpcError({
        code: -32600,
        message: "a SclangService may not call hello",
      });
    }
    if (
      method === "release" &&
      (params as { all?: unknown } | undefined)?.all
    ) {
      throw new RpcError({
        code: -32600,
        message: "a SclangService may not release every handle",
      });
    }
    const current = client;
    if (!current) {
      throw new RpcError({
        code: NOT_CONNECTED,
        message: "sclang is not connected",
      });
    }
    const call = current.request as (
      method: string,
      params?: unknown,
      options?: CallOptions,
    ) => Promise<unknown>;
    const result = await call.call(current, method, params, options);
    if (current !== client) {
      return result;
    }
    collectHandles(result, handles);
    if (method === "subscribe") {
      subscriptions.add((result as { subscription: string }).subscription);
    }
    if (method === "unsubscribe") {
      subscriptions.delete((params as { subscription: string }).subscription);
    }
    if (method === "release") {
      for (const handle of (params as { handles: number[] }).handles) {
        handles.delete(handle);
      }
    }
    return result;
  }

  async function call(
    method: string,
    params?: ApiCall["params"],
    options?: CallOptions,
  ): Promise<Json> {
    if (!method.includes(".") || method.startsWith("rpc.")) {
      throw new RpcError({
        code: -32600,
        message: `a SclangService calls ${method} with request`,
      });
    }
    const current = client;
    if (!current) {
      throw new RpcError({
        code: NOT_CONNECTED,
        message: "sclang is not connected",
      });
    }
    const result = await current.call(
      method as ApiCall["method"],
      params,
      options,
    );
    if (current === client) {
      collectHandles(result, handles);
    }
    return result;
  }

  return {
    request: request as SclangService["request"],
    call,
    on(method, listener) {
      return follow({ listen: (current) => current.on(method, listener) });
    },
    onOsc(address, listener) {
      return follow({ listen: (current) => current.onOsc(address, listener) });
    },
    onReady(listener) {
      listener(client !== undefined);
      readyListeners.add(listener);
      return () => readyListeners.delete(listener);
    },
    async dispose() {
      stopFollowing();
      for (const entry of listeners) {
        entry.off?.();
      }
      listeners.clear();
      readyListeners.clear();
      const current = client;
      client = undefined;
      if (current && !current.closed) {
        for (const subscription of subscriptions) {
          await current
            .request("unsubscribe", { subscription })
            .catch(() => {});
        }
        if (handles.size > 0) {
          await current
            .request("release", { handles: [...handles] })
            .catch(() => {});
        }
      }
      handles.clear();
      subscriptions.clear();
    },
  };
}
