import { INVALID_RESPONSE, RpcError, SclangClient } from "./client.ts";
import { Listeners } from "./listeners.ts";
import { CLOSE_REPLACED, websocketTransport } from "./transport.ts";

import type { Info } from "./protocol.ts";
import type { CloseInfo, Transport } from "./transport.ts";

/** Resolves after `ms` milliseconds. */
async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The bridge of a page: the URL of its WebSocket, or the error that kept it from starting. */
export type Bridge = { url: string } | { error: string };

export type Status =
  | { state: "connecting" }
  | { state: "ready"; info: Info }
  | { state: "sclang-gone" }
  | { state: "bridge-gone"; url: string }
  | { state: "replaced" }
  | { state: "failed"; message: string };

/** The text of the status bar for `status`. */
export function statusText(status: Status): string {
  switch (status.state) {
    case "connecting":
      return "sclang: connecting…";
    case "ready":
      return `sclang ${status.info.version} · UDP ${status.info.langPort}`;
    case "sclang-gone":
      return "sclang is not connected";
    case "bridge-gone":
      return `cannot reach the bridge at ${status.url}`;
    case "replaced":
      return "another window took the bridge: reload to take it back";
    case "failed":
      return `error: ${status.message}`;
  }
}

/** The light of the status bar for `status`: on while sclang answers, waiting while the page connects, else error. */
export function statusLight(status: Status): "on" | "waiting" | "error" {
  switch (status.state) {
    case "ready":
      return "on";
    case "connecting":
      return "waiting";
    case "sclang-gone":
    case "bridge-gone":
    case "replaced":
    case "failed":
      return "error";
  }
}

/** A connection to sclang through a bridge. It reconnects until another page takes the bridge. */
export interface Connection {
  /** Calls `listener` with the status now and at every change, and returns the function that removes it. */
  onStatus: (listener: (status: Status) => void) => () => void;
  /** Calls `listener` with the client while sclang answers hello, else with undefined, now and at every change. */
  onClient: (
    listener: (client: SclangClient | undefined) => void,
  ) => () => void;
  /** The client of the open WebSocket, whether sclang answers or not. */
  current: () => SclangClient | undefined;
  /** The client while sclang answers hello. */
  ready: () => SclangClient | undefined;
  /** Asks hello again on the open WebSocket, if sclang does not answer yet. */
  greet: () => void;
}

/** Connects to sclang through `bridge`, which the page gets from the app or from a dev server. */
export function connectSclang(bridge: Bridge | undefined): Connection {
  let status: Status = { state: "connecting" };
  let client: SclangClient | undefined;
  let ready: SclangClient | undefined;
  const statusListeners = new Listeners<Status>();
  const clientListeners = new Listeners<SclangClient | undefined>();

  function setStatus(next: Status) {
    status = next;
    statusListeners.emit(next);
  }

  function setReady(next: SclangClient | undefined) {
    if (ready === next) {
      return;
    }
    ready = next;
    clientListeners.emit(next);
  }

  /** The client whose hello is under way: one at a time. */
  let greeting: SclangClient | undefined;

  /**
   * Asks hello until sclang answers, or until `current` stops being the client, and makes the status ready then.
   * While sclang does not answer, the status is sclang-gone, and hello comes again a second after each failure.
   */
  async function greet(current: SclangClient) {
    if (greeting === current) {
      return;
    }
    greeting = current;
    try {
      for (;;) {
        // Another task changes client: a while on it looks unmodified to rslint.
        if (client !== current) {
          return;
        }
        try {
          const info = await current.request("hello", undefined, {
            timeout: 2000,
          });
          if (client !== current) {
            return;
          }
          setStatus({ state: "ready", info });
          setReady(current);
          return;
        } catch (error) {
          if (client !== current) {
            return;
          }
          if (error instanceof RpcError && error.code === INVALID_RESPONSE) {
            setStatus({ state: "failed", message: error.message });
            setReady(undefined);
          } else {
            gone();
          }
          await delay(1000);
        }
      }
    } finally {
      if (greeting === current) {
        greeting = undefined;
      }
    }
  }

  function gone() {
    if (status.state !== "sclang-gone") {
      setStatus({ state: "sclang-gone" });
    }
    setReady(undefined);
  }

  /** Connects once, and resolves when the connection closes, with the reason, or with undefined if it never opened. */
  async function connectOnce(url: string): Promise<CloseInfo | undefined> {
    let transport: Transport;
    try {
      transport = await websocketTransport(url);
    } catch {
      return undefined;
    }
    const closed = new Promise<CloseInfo>((resolve) => {
      transport.onClose(resolve);
    });
    const next = new SclangClient(transport);
    client = next;
    next.on("unreachable", () => {
      if (client !== next) {
        return;
      }
      gone();
      void greet(next);
    });
    void greet(next);
    const reason = await closed;
    if (client === next) {
      client = undefined;
      setReady(undefined);
    }
    return reason;
  }

  async function run(url: string) {
    for (;;) {
      const reason = await connectOnce(url);
      if (reason?.code === CLOSE_REPLACED) {
        setStatus({ state: "replaced" });
        return;
      }
      setStatus({ state: "bridge-gone", url });
      await delay(1000);
    }
  }

  if (!bridge) {
    setStatus({ state: "failed", message: "the page knows no bridge" });
  } else if ("error" in bridge) {
    setStatus({ state: "failed", message: bridge.error });
  } else {
    void run(bridge.url);
  }

  return {
    onStatus(listener) {
      listener(status);
      return statusListeners.add(listener);
    },
    onClient(listener) {
      listener(ready);
      return clientListeners.add(listener);
    },
    current: () => client,
    ready: () => ready,
    greet() {
      if (client && !ready) {
        void greet(client);
      }
    },
  };
}
