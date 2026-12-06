import type {
  DataCallback,
  Disposable,
  Event,
  Message,
  MessageReader,
  MessageWriter,
  PartialMessageInfo,
} from "vscode-languageserver-protocol";
import { RpcError, type SclangClient } from "./client.ts";
import type { Json } from "./protocol.ts";
import { Listeners } from "./transport.ts";

/** LSP error code of a request that the language server did not answer in time, or that never reached it. */
export const REQUEST_FAILED = -32803;

// The first lsp.start builds the help index of SCDoc: about 1.5 s on this machine.
const START_TIMEOUT = 30_000;

/** A channel of text messages to the LanguageServer quark, such as the WebSocket at `/lsp` of the Rust bridge. */
export interface LspChannel {
  /** Sends one LSP message as JSON text. Throws when the channel is closed. */
  send(text: string): void;
  /** Adds a listener of the messages of the language server, and returns the function that removes it. */
  onMessage(listener: (text: string) => void): () => void;
  /** Adds a listener of the close of the channel, and returns the function that removes it. */
  onClose(listener: () => void): () => void;
  close(): void;
}

/** Opens a WebSocket at `url`, such as `ws://127.0.0.1:57131/lsp`, and resolves with its channel once it is open. */
export function websocketChannel(url: string): Promise<LspChannel> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages = new Listeners<string>();
    const closes = new Listeners<void>();
    const channel: LspChannel = {
      send(text) {
        if (socket.readyState !== WebSocket.OPEN) throw new Error("the channel of the language server is closed");
        socket.send(text);
      },
      onMessage: (listener) => messages.add(listener),
      onClose: (listener) => closes.add(listener),
      close: () => socket.close(),
    };
    socket.onopen = () => resolve(channel);
    // An error before the open is a failed open. After it, the close follows.
    socket.onerror = () => reject(new Error(`cannot open ${url}`));
    socket.onclose = () => closes.emit();
    socket.onmessage = (event) => {
      if (typeof event.data === "string") messages.emit(event.data);
    };
  });
}

type Id = number | string;

type Fields = { jsonrpc: string; id?: Id; method?: string; params?: { [key: string]: unknown } };

function never<T>(): Event<T> {
  return () => ({ dispose() {} });
}

/** The messages for the language client, kept until it listens. */
class SessionReader implements MessageReader {
  readonly onError = never<Error>();
  readonly onClose = never<void>();
  readonly onPartialMessage = never<PartialMessageInfo>();
  private callback: DataCallback | undefined;
  private early: Message[] = [];

  deliver(message: object) {
    if (this.callback) this.callback(message as Message);
    else this.early.push(message as Message);
  }

  listen(callback: DataCallback): Disposable {
    this.callback = callback;
    for (const message of this.early.splice(0)) callback(message);
    return { dispose: () => (this.callback = undefined) };
  }

  dispose() {
    this.callback = undefined;
    this.early = [];
  }
}

/**
 * The LSP session between a language client and the LanguageServer quark, over `channel`. `lsp.start`, through the
 * RPC client, replaces `initialize`, and every other message travels on the channel. `reader` and `writer` are the
 * message transports of the language client.
 *
 * The session answers `shutdown` itself, and keeps `initialized` and `exit` from the quark: there, `shutdown` and
 * `exit` end sclang. The reader never closes: when the channel closes, `onLost` reports it. Stop the language client,
 * then dispose the session, which closes the channel.
 */
export class LspSession {
  readonly reader: MessageReader;
  readonly writer: MessageWriter;
  private readonly client: SclangClient;
  private readonly channel: LspChannel;
  private readonly timeout: number;
  private readonly port: number | undefined;
  private readonly ignoredCapabilities: readonly string[];
  private readonly toClient = new SessionReader();
  /** The timers of the requests that wait for the server, by `String(id)`: the quark turns an id of digits into a number. */
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lost = new Listeners<void>();
  private readonly stopListening: () => void;
  private readonly stopWatching: () => void;

  /**
   * `timeout` is the time a request of the language client waits for its response, in milliseconds: 10 s. `port` is
   * the TCP port of the channel, which sclang dials when it has no SCLANG_LSP_PORT. `ignoredCapabilities` names the
   * capabilities of the server that the session leaves out of its answer to initialize.
   */
  constructor(
    client: SclangClient,
    channel: LspChannel,
    options: { timeout?: number; port?: number; ignoredCapabilities?: readonly string[] } = {},
  ) {
    this.client = client;
    this.channel = channel;
    this.timeout = options.timeout ?? 10_000;
    this.port = options.port;
    this.ignoredCapabilities = options.ignoredCapabilities ?? [];
    this.reader = this.toClient;
    this.writer = {
      onError: never(),
      onClose: never(),
      write: async (message) => this.fromClient(message as Fields),
      end() {},
      dispose() {},
    };
    this.stopListening = channel.onMessage((text) => this.fromServer(text));
    this.stopWatching = channel.onClose(() => this.lost.emit());
  }

  /** Adds a listener of a channel that closed, as when sclang recompiles or exits, and returns the function that removes it. */
  onLost(listener: () => void): () => void {
    return this.lost.add(listener);
  }

  dispose() {
    this.stopListening();
    this.stopWatching();
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    this.toClient.dispose();
    this.channel.close();
  }

  private fromClient(message: Fields) {
    const { id, method, params } = message;
    if (method === undefined || id === undefined) {
      if (method === "$/cancelRequest") this.settle(params?.id);
      if (method !== "initialized" && method !== "exit") this.forward(message);
    } else if (method === "initialize") {
      void this.initialize(id, params?.capabilities);
    } else if (method === "shutdown") {
      this.toClient.deliver({ jsonrpc: "2.0", id, result: null });
    } else {
      this.wait(id);
      this.forward(message, id);
    }
  }

  private async initialize(id: Id, capabilities: unknown) {
    try {
      const clientCapabilities = (capabilities ?? {}) as { [key: string]: Json };
      const params = this.port === undefined ? { capabilities: clientCapabilities } : { capabilities: clientCapabilities, port: this.port };
      const serverCapabilities = { ...(await this.client.request("lsp.start", params, { timeout: START_TIMEOUT })) };
      for (const name of this.ignoredCapabilities) delete serverCapabilities[name];
      this.toClient.deliver({ jsonrpc: "2.0", id, result: { capabilities: serverCapabilities, serverInfo: { name: "LanguageServer.quark" } } });
    } catch (error) {
      this.fail(id, error instanceof RpcError ? error.code : REQUEST_FAILED, error instanceof Error ? error.message : String(error));
    }
  }

  /** Sends `message` to the language server. A request `id` that cannot leave fails at once. */
  private forward(message: Fields, id?: Id) {
    try {
      this.channel.send(JSON.stringify(message));
    } catch (error) {
      if (id === undefined) return;
      this.settle(id);
      this.fail(id, REQUEST_FAILED, error instanceof Error ? error.message : String(error));
    }
  }

  private fromServer(text: string) {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null || Array.isArray(message)) return;
    if ("id" in message && !("method" in message)) this.settle(message.id);
    // The quark leaves jsonrpc out of its responses.
    this.toClient.deliver({ jsonrpc: "2.0", ...message });
  }

  private wait(id: Id) {
    this.settle(id);
    const timer = setTimeout(() => {
      this.pending.delete(String(id));
      this.fail(id, REQUEST_FAILED, `no response from the language server within ${this.timeout / 1000} s`);
    }, this.timeout);
    this.pending.set(String(id), timer);
  }

  private settle(id: unknown) {
    clearTimeout(this.pending.get(String(id)));
    this.pending.delete(String(id));
  }

  private fail(id: Id, code: number, message: string) {
    this.toClient.deliver({ jsonrpc: "2.0", id, error: { code, message } });
  }
}
