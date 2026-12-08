import {
  NOT_CONNECTED,
  RpcError,
  type CallArgs,
  type CallOptions,
  type NotificationMethod,
  type NotificationParams,
  type SclangClient,
} from "./client.ts";
import type { Connection } from "./connection.ts";
import type { AllMethods, AnyMethodName } from "./protocol.ts";

/** The methods that a service may call: all but `hello`, which only the connection sends. */
export type ServiceMethod = Exclude<AnyMethodName, "hello">;

/** A connection to sclang as one of its users sees it, such as a plugin of sc-app. */
export interface SclangService {
  /** Calls `method` like `SclangClient.request`. `hello` and `release` with `all` reject with -32600. */
  request<M extends ServiceMethod>(method: M, ...args: CallArgs<M>): Promise<AllMethods[M]["result"]>;
  /** Adds a listener of the notification `method`, and returns the function that removes it. */
  on<N extends NotificationMethod>(method: N, listener: (params: NotificationParams<N>) => void): () => void;
  /** Calls `listener` with true while sclang answers, now and at every change; returns the function that removes it. */
  onReady(listener: (ready: boolean) => void): () => void;
}

/** The SclangService of one user, with the cleanup of what that user left in sclang. */
export interface ScopedSclangService extends SclangService {
  /** Unsubscribes the subscriptions and closes the scopes of its user, releases its handles, and stops following the connection. */
  dispose(): Promise<void>;
}

type Listener = { method: string; listener: (params: never) => void; off?: () => void };

/** Collects the handle of every object description in `value`. */
function collectHandles(value: unknown, handles: Set<number>) {
  if (Array.isArray(value)) {
    for (const item of value) collectHandles(item, handles);
  } else if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.class === "string" && typeof record.handle === "number") handles.add(record.handle);
    for (const item of Object.values(record)) collectHandles(item, handles);
  }
}

/**
 * A SclangService over `connection`, for one of its users. `hello` would release the handles and stop the
 * subscriptions of every user, and so would `release` with `all`.
 */
export function createSclangService(connection: Connection): ScopedSclangService {
  const handles = new Set<number>();
  const subscriptions = new Set<string>();
  const scopes = new Set<string>();
  const readyListeners = new Set<(ready: boolean) => void>();
  const listeners = new Set<Listener>();
  let client: SclangClient | undefined;

  const attach = (entry: Listener) => {
    entry.off = client?.on(entry.method as never, entry.listener);
  };

  const stopFollowing = connection.onClient((next) => {
    if (next === client) return;
    for (const entry of listeners) entry.off?.();
    client = next;
    // The new client said hello, which dropped every handle, subscription and scope in sclang.
    handles.clear();
    subscriptions.clear();
    scopes.clear();
    for (const entry of listeners) attach(entry);
    for (const listener of [...readyListeners]) listener(next !== undefined);
  });

  async function request(method: string, params?: unknown, options?: CallOptions): Promise<unknown> {
    if (method === "hello") throw new RpcError({ code: -32600, message: "a SclangService may not call hello" });
    if (method === "release" && (params as { all?: unknown } | undefined)?.all) {
      throw new RpcError({ code: -32600, message: "a SclangService may not release every handle" });
    }
    const current = client;
    if (!current) throw new RpcError({ code: NOT_CONNECTED, message: "sclang is not connected" });
    const call = current.request as (method: string, params?: unknown, options?: CallOptions) => Promise<unknown>;
    const result = await call.call(current, method, params, options);
    if (current !== client) return result;
    collectHandles(result, handles);
    if (method === "subscribe") subscriptions.add((result as { subscription: string }).subscription);
    if (method === "unsubscribe") subscriptions.delete((params as { subscription: string }).subscription);
    if (method === "scope" && (params as { scope?: string } | undefined)?.scope === undefined) scopes.add((result as { scope: string }).scope);
    if (method === "unscope") scopes.delete((params as { scope: string }).scope);
    if (method === "release") for (const handle of (params as { handles: number[] }).handles) handles.delete(handle);
    return result;
  }

  return {
    request: request as SclangService["request"],
    on(method, listener) {
      const entry: Listener = { method, listener: listener as (params: never) => void };
      listeners.add(entry);
      attach(entry);
      return () => {
        entry.off?.();
        listeners.delete(entry);
      };
    },
    onReady(listener) {
      listener(client !== undefined);
      readyListeners.add(listener);
      return () => readyListeners.delete(listener);
    },
    async dispose() {
      stopFollowing();
      for (const entry of listeners) entry.off?.();
      listeners.clear();
      readyListeners.clear();
      const current = client;
      client = undefined;
      if (current && !current.closed) {
        for (const subscription of subscriptions) await current.request("unsubscribe", { subscription }).catch(() => {});
        for (const scope of scopes) await current.request("unscope", { scope }).catch(() => {});
        if (handles.size > 0) await current.request("release", { handles: [...handles] }).catch(() => {});
      }
      handles.clear();
      subscriptions.clear();
      scopes.clear();
    },
  };
}
