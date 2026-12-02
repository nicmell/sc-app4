import type {
  DataCallback,
  Disposable,
  Event,
  Message,
  MessageReader,
  MessageWriter,
  PartialMessageInfo,
} from "vscode-languageserver-protocol";

/** Where the messages of the language server arrive, such as the Tauri channel of lsp_attach. */
export interface MessageSource {
  onmessage: (message: Message) => void;
}

class Emitter<T> {
  private listeners = new Set<(value: T) => unknown>();

  readonly event: Event<T> = (listener) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };

  fire(value: T) {
    for (const listener of this.listeners) listener(value);
  }

  clear() {
    this.listeners.clear();
  }
}

/** The messages of the language server, from a source such as the channel of lsp_attach. */
export class TauriMessageReader implements MessageReader {
  private readonly errors = new Emitter<Error>();
  private readonly closes = new Emitter<void>();
  private readonly partials = new Emitter<PartialMessageInfo>();
  private callback: DataCallback | undefined;
  private early: Message[] = [];

  readonly onError = this.errors.event;
  readonly onClose = this.closes.event;
  readonly onPartialMessage = this.partials.event;

  constructor(source: MessageSource) {
    source.onmessage = (message) => {
      if (this.callback) this.callback(message);
      else this.early.push(message);
    };
  }

  listen(callback: DataCallback): Disposable {
    this.callback = callback;
    for (const message of this.early.splice(0)) callback(message);
    return { dispose: () => (this.callback = undefined) };
  }

  dispose() {
    this.callback = undefined;
    this.errors.clear();
    this.closes.clear();
    this.partials.clear();
  }
}

/** The messages for the language server, each passed to `send`, such as the lsp_send command. */
export class TauriMessageWriter implements MessageWriter {
  private readonly errors = new Emitter<[Error, Message | undefined, number | undefined]>();
  private readonly closes = new Emitter<void>();
  private readonly send: (message: Message) => Promise<unknown>;

  readonly onError = this.errors.event;
  readonly onClose = this.closes.event;

  constructor(send: (message: Message) => Promise<unknown>) {
    this.send = send;
  }

  async write(message: Message): Promise<void> {
    try {
      await this.send(message);
    } catch (failure) {
      const error = failure instanceof Error ? failure : new Error(String(failure));
      this.errors.fire([error, message, undefined]);
      throw error;
    }
  }

  end() {}

  dispose() {
    this.errors.clear();
    this.closes.clear();
  }
}
