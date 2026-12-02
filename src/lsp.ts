import { Channel, invoke } from "@tauri-apps/api/core";
import { MonacoLanguageClient } from "monaco-languageclient";
import type { Message, Range } from "vscode-languageserver-protocol";
import { TauriMessageReader, TauriMessageWriter } from "./lspTransport";
import { monaco, monacoReady } from "./monaco";
import { evalCode, rpc } from "./sclang";

let started: Promise<MonacoLanguageClient | undefined> | undefined;

/** Starts the language client once, if sclang has the LanguageServer quark. */
export function startLanguageClient(documentUri: string): Promise<MonacoLanguageClient | undefined> {
  started ??= start(documentUri).catch((error) => {
    console.warn("language client:", error);
    return undefined;
  });
  return started;
}

async function start(documentUri: string) {
  // The client needs the VS Code services, which start apart from sclang.
  await monacoReady;
  if (!(await rpc("lsp.available"))) return undefined;
  const channel = new Channel<Message>();
  const reader = new TauriMessageReader(channel);
  await invoke("lsp_attach", { onMessage: channel });
  const client = new MonacoLanguageClient({
    name: "SuperCollider",
    clientOptions: { documentSelector: [{ language: "supercollider" }] },
    messageTransports: { reader, writer: new TauriMessageWriter((message) => invoke("lsp_send", { message })) },
  });
  await client.start();
  await rpc("document.setCurrent", { uri: documentUri });
  return client;
}

// The lenses of the LanguageServer quark call this command of its VS Code extension, with the
// URI of the document and the range of a region.
monaco.editor.registerCommand("supercollider.evaluateSelection", (_accessor, uri: string, range: Range) => {
  const model = monaco.editor.getModel(monaco.Uri.parse(uri));
  if (!model) return;
  const { start, end } = range;
  const code = model.getValueInRange(new monaco.Range(start.line + 1, start.character + 1, end.line + 1, end.character + 1));
  evalCode(code).catch(console.error);
});
