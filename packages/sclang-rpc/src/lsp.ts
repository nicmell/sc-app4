import { RpcError } from "./client.ts";
import { errorMessage } from "./error-message.ts";
import { isJsonObject, isRecord } from "./guards.ts";
import { Listeners } from "./listeners.ts";

import type { SclangClient } from "./client.ts";
import type {
  DataCallback,
  Disposable,
  Event,
  Message,
  MessageReader,
  MessageWriter,
  PartialMessageInfo,
  ResponseMessage,
} from "vscode-languageserver-protocol";

/** LSP error code of a request that the language server did not answer in time, or that never reached it. */
export const REQUEST_FAILED = -32803;

// The first lsp.start builds the help index of SCDoc: about 1.5 s on this machine.
const START_TIMEOUT = 30_000;

// A datagram holds 65,507 bytes, and the escapes of JSON can double the text of a part.
export const PART_BYTES = 30_000;

/** The error of `lsp.message` while the language server is not running, as after a restart of sclang. */
const LANGUAGE_SERVER_DOWN = -32003;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Cuts `text` into parts of at most `limit` bytes of UTF-8, between whole characters. */
export function splitUtf8(text: string, limit: number): string[] {
  const bytes = encoder.encode(text);
  if (bytes.length <= limit) {
    return [text];
  }
  const parts: string[] = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // A continuation byte, 10xxxxxx, belongs to the character before it.
    while (end < bytes.length && ((bytes[end] ?? 0) & 0xc0) === 0x80) {
      end--;
    }
    parts.push(decoder.decode(bytes.subarray(start, end)));
    start = end;
  }
  return parts;
}

type Id = number | string;

interface Fields {
  jsonrpc: string;
  id?: Id;
  method?: string;
  params?: { [key: string]: unknown };
}

function never<T>(): Event<T> {
  return () => ({ dispose: noop });
}

/** The method of an interface that has nothing to do here. */
function noop(): void {
  return undefined;
}

/** The messages for the language client, kept until it listens. */
class SessionReader implements MessageReader {
  readonly onError = never<Error>();
  readonly onClose: Event<void> = never();
  readonly onPartialMessage = never<PartialMessageInfo>();
  private callback: DataCallback | undefined;
  private early: Message[] = [];

  deliver(message: Message | ResponseMessage) {
    if (this.callback) {
      this.callback(message);
    } else {
      this.early.push(message);
    }
  }

  listen(callback: DataCallback): Disposable {
    this.callback = callback;
    for (const message of this.early.splice(0)) {
      callback(message);
    }
    return {
      dispose: () => {
        this.callback = undefined;
      },
    };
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
  private readonly lost = new Listeners<void>();
  /** The parts of a message of sclang that arrived so far. */
  private incoming = "";
  private readonly stopListening: () => void;
  private readonly stopStrays: () => void;

  /** `timeout` is the time a request of the language client waits for its response, in milliseconds: 10 s. */
  constructor(
    client: SclangClient,
    options: { timeout?: number | undefined } = {},
  ) {
    this.client = client;
    this.timeout = options.timeout ?? 10_000;
    this.reader = this.toClient;
    this.writer = {
      onError: never(),
      onClose: never(),
      // rslint-disable-next-line @typescript-eslint/require-await -- MessageWriter.write returns a promise, and the session sends at once.
      write: async (message) => {
        this.fromClient(message);
      },
      end: noop,
      dispose: noop,
    };
    this.stopListening = client.on("lsp", ({ message, more }) => {
      this.fromServer(message, more);
    });
    this.stopStrays = client.onStray(({ error }) => {
      if (isRecord(error) && error["code"] === LANGUAGE_SERVER_DOWN) {
        this.lost.emit();
      }
    });
  }

  /** Adds a listener of a language server that stopped running, and returns the function that removes it. */
  onLost(listener: () => void): () => void {
    return this.lost.add(listener);
  }

  dispose(): void {
    this.stopListening();
    this.stopStrays();
    for (const timer of this.pending.values()) {
      clearTimeout(timer);
    }
    this.pending.clear();
    this.toClient.dispose();
  }

  private fromClient(message: Fields) {
    const { id, method, params } = message;
    if (method === undefined || id === undefined) {
      if (method === "$/cancelRequest") {
        this.settle(params?.["id"]);
      }
      if (method !== "initialized" && method !== "exit") {
        this.forward(message);
      }
    } else if (method === "initialize") {
      void this.initialize(id, params?.["capabilities"]);
    } else if (method === "shutdown") {
      this.toClient.deliver({ jsonrpc: "2.0", id, result: null });
    } else {
      this.wait(id);
      this.forward(message, id);
    }
  }

  private async initialize(id: Id, capabilities: unknown) {
    try {
      const params = {
        capabilities: isJsonObject(capabilities) ? capabilities : {},
      };
      const result = await this.client.request("lsp.start", params, {
        timeout: START_TIMEOUT,
      });
      this.toClient.deliver({
        jsonrpc: "2.0",
        id,
        result: {
          capabilities: result,
          serverInfo: { name: "LanguageServer.quark" },
        },
      });
    } catch (error) {
      this.fail(
        id,
        error instanceof RpcError ? error.code : REQUEST_FAILED,
        errorMessage(error),
      );
    }
  }

  /** Sends `message` to sclang, in parts if it is long. A request `id` that cannot leave fails at once. */
  private forward(message: Fields, id?: Id) {
    try {
      const parts = splitUtf8(JSON.stringify(message), PART_BYTES);
      for (const [index, part] of parts.entries()) {
        this.client.notify(
          "lsp.message",
          index < parts.length - 1
            ? { message: part, more: true }
            : { message: part },
        );
      }
    } catch (error) {
      if (id === undefined) {
        return;
      }
      this.settle(id);
      this.fail(id, REQUEST_FAILED, errorMessage(error));
    }
  }

  private fromServer(text: string, more?: boolean) {
    this.incoming += text;
    if (more === true) {
      return;
    }
    const whole = this.incoming;
    this.incoming = "";
    let message: unknown;
    try {
      message = JSON.parse(whole);
    } catch {
      return;
    }
    if (
      typeof message !== "object" ||
      message === null ||
      Array.isArray(message)
    ) {
      return;
    }
    if ("id" in message && !("method" in message)) {
      this.settle(message.id);
    }
    // The quark leaves jsonrpc out of its responses.
    this.toClient.deliver({ jsonrpc: "2.0", ...message });
  }

  private wait(id: Id) {
    this.settle(id);
    const timer = setTimeout(() => {
      this.pending.delete(String(id));
      this.fail(
        id,
        REQUEST_FAILED,
        `no response from the language server within ${this.timeout / 1000} s`,
      );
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
