import { NOT_CONNECTED, RpcError } from "./client.ts";
import { isRecord } from "./guards.ts";
import { Listeners } from "./listeners.ts";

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

/** Listens on `client`, and returns the function that stops: a listener that moves to each new client. */
type Follower = (client: SclangClient) => () => void;

/** Collects the handle of every object description in `value`. */
function collectHandles(value: unknown, handles: Set<number>) {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectHandles(item, handles);
    }
  } else if (isRecord(value)) {
    if (
      typeof value["class"] === "string" &&
      typeof value["handle"] === "number"
    ) {
      handles.add(value["handle"]);
    }
    for (const item of Object.values(value)) {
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
  const readyListeners = new Listeners<boolean>();
  /** Each follower, with the function that stops it on the client of now. */
  const followers = new Map<Follower, (() => void) | undefined>();
  let client: SclangClient | undefined;

  const attach = (follower: Follower) => {
    followers.set(follower, client && follower(client));
  };

  const follow = (follower: Follower) => {
    attach(follower);
    return () => {
      followers.get(follower)?.();
      followers.delete(follower);
    };
  };

  const stopFollowing = connection.onClient((next) => {
    if (next === client) {
      return;
    }
    for (const stop of followers.values()) {
      stop?.();
    }
    client = next;
    // The new client said hello, which dropped every handle and subscription in sclang.
    handles.clear();
    subscriptions.clear();
    for (const follower of followers.keys()) {
      attach(follower);
    }
    readyListeners.emit(next !== undefined);
  });

  async function request<M extends ServiceMethod>(
    method: M,
    ...args: CallArgs<M>
  ): Promise<AllMethods[M]["result"]> {
    // As Params<M>, the params narrow to a union of every method, whose keys tsc cannot read.
    const params: unknown = args[0];
    // A service written in JavaScript can still ask for hello.
    const name: string = method;
    if (name === "hello") {
      throw new RpcError({
        code: -32600,
        message: "a SclangService may not call hello",
      });
    }
    if (method === "release" && isRecord(params) && params["all"] === true) {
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
    const result = await current.request(method, ...args);
    if (current === client) {
      track(method, params, result);
    }
    return result;
  }

  /** Keeps the handles and the subscriptions that `method` made or ended, to clean them up at `dispose`. */
  function track(method: string, params: unknown, result: unknown) {
    collectHandles(result, handles);
    if (
      method === "subscribe" &&
      isRecord(result) &&
      typeof result["subscription"] === "string"
    ) {
      subscriptions.add(result["subscription"]);
    }
    if (
      method === "unsubscribe" &&
      isRecord(params) &&
      typeof params["subscription"] === "string"
    ) {
      subscriptions.delete(params["subscription"]);
    }
    if (
      method === "release" &&
      isRecord(params) &&
      Array.isArray(params["handles"])
    ) {
      for (const handle of params["handles"]) {
        if (typeof handle === "number") {
          handles.delete(handle);
        }
      }
    }
  }

  async function call(
    method: ApiCall["method"],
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
    const result = await current.call(method, params, options);
    if (current === client) {
      collectHandles(result, handles);
    }
    return result;
  }

  return {
    request,
    call,
    on(method, listener) {
      return follow((current) => current.on(method, listener));
    },
    onOsc(address, listener) {
      return follow((current) => current.onOsc(address, listener));
    },
    onReady(listener) {
      listener(client !== undefined);
      return readyListeners.add(listener);
    },
    async dispose() {
      stopFollowing();
      for (const stop of followers.values()) {
        stop?.();
      }
      followers.clear();
      readyListeners.clear();
      const current = client;
      client = undefined;
      if (current && !current.closed) {
        for (const subscription of subscriptions) {
          await current.request("unsubscribe", { subscription }).catch(() => {
            // Best effort: when sclang is gone, its subscriptions are gone with it.
          });
        }
        if (handles.size > 0) {
          await current
            .request("release", { handles: [...handles] })
            .catch(() => {
              // Best effort: when sclang is gone, its handles are gone with it.
            });
        }
      }
      handles.clear();
      subscriptions.clear();
    },
  };
}
