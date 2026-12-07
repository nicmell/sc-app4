import { DISCONNECTED, NOT_CONNECTED, RpcError, SclangClient, type NotificationMethod, type NotificationParams } from "./client.ts";
import { bridgeChannel, type LspChannel } from "./lsp.ts";
import type { Info } from "./protocol.ts";
import { CLOSE_REPLACED, Listeners, websocketTransport, type BridgeTransport, type CloseInfo, type StdioChunk } from "./transport.ts";

/**
 * The bridge of a page: the URL of its WebSocket, with the TCP port of its channel of the language server when it has
 * one. Or the error that kept it from starting.
 */
export type Bridge = { url: string; lspPort?: number } | { error: string };

export type Status =
  | { state: "connecting" }
  | { state: "starting" }
  | { state: "ready"; info: Info }
  | { state: "sclang-gone" }
  | { state: "stopped"; reason: string }
  | { state: "bridge-gone"; url: string }
  | { state: "replaced" }
  | { state: "failed"; message: string };

/** The text of the status bar for `status`. */
export function statusText(status: Status): string {
  switch (status.state) {
    case "connecting":
      return "sclang: connecting…";
    case "starting":
      return "sclang: starting…";
    case "ready":
      return `sclang ${status.info.version} · UDP ${status.info.langPort}`;
    case "sclang-gone":
      return "sclang is not connected";
    case "stopped":
      return `sclang stopped: ${status.reason}`;
    case "bridge-gone":
      return `cannot reach the bridge at ${status.url}`;
    case "replaced":
      return "another window took the bridge: reload to take it back";
    case "failed":
      return `error: ${status.message}`;
  }
}

/**
 * A connection to sclang through a bridge, which starts sclang when the connection opens. It reconnects until another
 * page takes the bridge.
 */
export interface Connection {
  /** Calls `listener` with the status now and at every change, and returns the function that removes it. */
  onStatus(listener: (status: Status) => void): () => void;
  /** Calls `listener` with the client while sclang answers hello, else with undefined, now and at every change. */
  onClient(listener: (client: SclangClient | undefined) => void): () => void;
  /** The client of the open WebSocket, whether sclang answers or not. */
  current(): SclangClient | undefined;
  /** The client while sclang answers hello. */
  ready(): SclangClient | undefined;
  /** Asks hello again on the open WebSocket, if sclang runs and does not answer yet. */
  greet(): void;
  /** Starts sclang, unless it runs. */
  start(): void;
  /** Stops sclang. */
  stop(): void;
  /**
   * Adds a listener of the notification `method` on the client of each WebSocket, whether sclang answers hello or not,
   * and returns the function that removes it.
   */
  on<N extends NotificationMethod>(method: N, listener: (params: NotificationParams<N>) => void): () => void;
  /** Writes `text` to the stdin of sclang, through the open WebSocket. Throws an RpcError while none is open. */
  sendStdin(text: string): void;
  /** Adds a listener of the output of sclang on each WebSocket, and returns the function that removes it. */
  onStdio(listener: (chunk: StdioChunk) => void): () => void;
  /** The channel of the language server on the open WebSocket, or undefined while none is open. */
  lspChannel(): LspChannel | undefined;
}

const encoder = new TextEncoder();

/** Connects to sclang through `bridge`, which the page gets from the app or from a dev server. */
export function connectSclang(bridge: Bridge | undefined): Connection {
  let status: Status = { state: "connecting" };
  let socket: BridgeTransport | undefined;
  let client: SclangClient | undefined;
  let ready: SclangClient | undefined;
  const statusListeners = new Set<(status: Status) => void>();
  const clientListeners = new Set<(client: SclangClient | undefined) => void>();
  const notificationListeners = new Map<string, Set<(params: unknown) => void>>();
  const stdioListeners = new Listeners<StdioChunk>();

  function setStatus(next: Status) {
    status = next;
    for (const listener of [...statusListeners]) listener(next);
  }

  function setReady(next: SclangClient | undefined) {
    if (ready === next) return;
    ready = next;
    for (const listener of [...clientListeners]) listener(next);
  }

  /** The client whose hello is under way: one at a time. */
  let greeting: SclangClient | undefined;

  /** The pid of the sclang of the open WebSocket, from its `/start` to its `/stop`. */
  let pid: number | undefined;

  /**
   * Asks hello until sclang answers, or until `current` stops being the client or sclang stops, and makes the status
   * ready then. Hello comes again a second after each failure. A failure keeps the status starting, and makes any other
   * status sclang-gone.
   */
  async function greet(current: SclangClient) {
    if (greeting === current) return;
    greeting = current;
    try {
      while (client === current && pid !== undefined) {
        try {
          const info = await current.request("hello", undefined, { timeout: 2000 });
          if (client !== current || pid === undefined) return;
          // The client first, so that a listener of the status ready finds it.
          setReady(current);
          setStatus({ state: "ready", info });
          return;
        } catch {
          if (client !== current || pid === undefined) return;
          if (status.state !== "starting") gone();
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    } finally {
      if (greeting === current) greeting = undefined;
    }
  }

  /** A `/start` of the bridge: sclang runs with `next`. A new pid starts again from starting. */
  function started(current: SclangClient, next: number) {
    if (pid === next) return;
    pid = next;
    setReady(undefined);
    setStatus({ state: "starting" });
    void greet(current);
  }

  /** A `/stop` of the bridge: sclang stopped, or did not start, for `reason`. */
  function stopped(current: SclangClient, reason: string) {
    pid = undefined;
    setReady(undefined);
    current.fail(`sclang stopped: ${reason}`);
    setStatus({ state: "stopped", reason });
  }

  function gone() {
    if (status.state !== "sclang-gone") setStatus({ state: "sclang-gone" });
    setReady(undefined);
  }

  /** Connects once, and resolves when the connection closes, with the reason, or with undefined if it never opened. */
  async function connectOnce(url: string): Promise<CloseInfo | undefined> {
    let transport: BridgeTransport;
    try {
      transport = await websocketTransport(url);
    } catch {
      return undefined;
    }
    // The bridge answers the open with /start or /stop, at the end of a stop of sclang if one is under way.
    if (status.state === "bridge-gone") setStatus({ state: "connecting" });
    const closed = new Promise<CloseInfo>((resolve) => transport.onClose(resolve));
    transport.onStdio((chunk) => stdioListeners.emit(chunk));
    const current = new SclangClient(transport);
    socket = transport;
    client = current;
    current.onNotification((method, params) => {
      for (const listener of [...(notificationListeners.get(method) ?? [])]) listener(params);
    });
    transport.onStart((next) => client === current && started(current, next));
    transport.onStop((reason) => client === current && stopped(current, reason));
    // Until sclang binds its port, the requests of starting get unreachable too.
    current.on("unreachable", () => {
      if (client !== current || pid === undefined) return;
      if (status.state !== "starting") gone();
      void greet(current);
    });
    const reason = await closed;
    if (socket === transport) socket = undefined;
    if (client === current) {
      client = undefined;
      pid = undefined;
      setReady(undefined);
    }
    return reason;
  }

  async function run(url: string) {
    for (;;) {
      const reason = await connectOnce(url);
      if (reason?.code === CLOSE_REPLACED) return setStatus({ state: "replaced" });
      setStatus({ state: "bridge-gone", url });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  if (!bridge) setStatus({ state: "failed", message: "the page knows no bridge" });
  else if ("error" in bridge) setStatus({ state: "failed", message: bridge.error });
  else void run(bridge.url);

  return {
    onStatus(listener) {
      listener(status);
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    onClient(listener) {
      listener(ready);
      clientListeners.add(listener);
      return () => clientListeners.delete(listener);
    },
    current: () => client,
    ready: () => ready,
    greet() {
      if (client && !ready && pid !== undefined) void greet(client);
    },
    start() {
      if (socket && !socket.closed) socket.start();
    },
    stop() {
      if (socket && !socket.closed) socket.stop();
    },
    on(method, listener) {
      let listeners = notificationListeners.get(method);
      if (!listeners) notificationListeners.set(method, (listeners = new Set()));
      const added = listener as (params: unknown) => void;
      listeners.add(added);
      return () => listeners.delete(added);
    },
    sendStdin(text) {
      if (!socket || socket.closed) throw new RpcError({ code: NOT_CONNECTED, message: "the bridge with sclang is not connected" });
      try {
        socket.sendStdin(encoder.encode(text));
      } catch (error) {
        throw new RpcError({ code: DISCONNECTED, message: `cannot write to sclang: ${error}` });
      }
    },
    onStdio: (listener) => stdioListeners.add(listener),
    lspChannel: () => (socket && !socket.closed ? bridgeChannel(socket) : undefined),
  };
}
