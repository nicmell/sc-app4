import { Channel, invoke } from "@tauri-apps/api/core";
import { MonacoLanguageClient } from "monaco-languageclient";
import type { Message, Range } from "vscode-languageserver-protocol";
import { evalCode, rpc } from "../bridge/client";
import { DOCUMENT_URI } from "../editor/document";
import { LANGUAGE, monaco, monacoReady } from "../editor/services";
import { TauriMessageReader, TauriMessageWriter } from "./transport";

let started: Promise<MonacoLanguageClient | undefined> | undefined;

/** Starts the language client once, if sclang has the LanguageServer quark. */
export function startLanguageClient(): Promise<MonacoLanguageClient | undefined> {
  started ??= start().catch((error) => {
    console.warn("language client:", error);
    return undefined;
  });
  return started;
}

async function start() {
  // The client needs the VS Code services, which start apart from sclang.
  await monacoReady;
  if (!(await rpc("lsp.available"))) return undefined;
  monaco.editor.registerCommand("supercollider.evaluateSelection", evaluateRange);
  const channel = new Channel<Message>();
  const reader = new TauriMessageReader(channel);
  await invoke("lsp_attach", { onMessage: channel });
  const client = new MonacoLanguageClient({
    name: "SuperCollider",
    clientOptions: { documentSelector: [{ language: LANGUAGE }] },
    messageTransports: { reader, writer: new TauriMessageWriter((message) => invoke("lsp_send", { message })) },
  });
  await client.start();
  await rpc("document.setCurrent", { uri: DOCUMENT_URI });
  return client;
}

// The lenses of the LanguageServer quark call this command of its VS Code extension, with the
// URI of the document and the range of a region.
function evaluateRange(_accessor: unknown, uri: string, range: Range) {
  const model = monaco.editor.getModel(monaco.Uri.parse(uri));
  if (!model) return;
  const { start, end } = range;
  const code = model.getValueInRange(new monaco.Range(start.line + 1, start.character + 1, end.line + 1, end.character + 1));
  evalCode(code).catch(console.error);
}
