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

/** LSP error code of a request that the language server did not answer in time, or that never reached it. */
export const REQUEST_FAILED = -32803;

// The first lsp.start builds the help index of SCDoc: about 1.5 s on this machine.
const START_TIMEOUT = 30_000;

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
 * The LSP session between a language client and the LanguageServer quark, which sclang runs behind
 * the bridge: `lsp.start` replaces `initialize`, and every other message travels as JSON text, in
 * `lsp.message` notifications to sclang and `lsp` notifications back. `reader` and `writer` are the
 * message transports of the language client.
 *
 * The reader never closes: when the connection of the client closes, stop the language client,
 * then dispose the session.
 */
export class LspSession {
  readonly reader: MessageReader;
  readonly writer: MessageWriter;
  private readonly client: SclangClient;
  private readonly timeout: number;
  private readonly toClient = new SessionReader();
  /** The timers of the requests that wait for the server, by `String(id)`: the quark turns an id of digits into a number. */
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly stopListening: () => void;

  /** `timeout` is the time a request of the language client waits for its response, in milliseconds: 10 s. */
  constructor(client: SclangClient, options: { timeout?: number } = {}) {
    this.client = client;
    this.timeout = options.timeout ?? 10_000;
    this.reader = this.toClient;
    this.writer = {
      onError: never(),
      onClose: never(),
      write: async (message) => this.fromClient(message as Fields),
      end() {},
      dispose() {},
    };
    this.stopListening = client.on("lsp", ({ message }) => this.fromServer(message));
  }

  dispose() {
    this.stopListening();
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    this.toClient.dispose();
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
      const params = { capabilities: (capabilities ?? {}) as { [key: string]: Json } };
      const result = await this.client.request("lsp.start", params, { timeout: START_TIMEOUT });
      this.toClient.deliver({ jsonrpc: "2.0", id, result: { capabilities: result, serverInfo: { name: "LanguageServer.quark" } } });
    } catch (error) {
      this.fail(id, error instanceof RpcError ? error.code : REQUEST_FAILED, error instanceof Error ? error.message : String(error));
    }
  }

  /** Sends `message` to sclang. A request `id` that cannot leave fails at once. */
  private forward(message: Fields, id?: Id) {
    try {
      this.client.notify("lsp.message", { message: JSON.stringify(message) });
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
