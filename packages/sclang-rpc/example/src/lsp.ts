import { MonacoLanguageClient } from "monaco-languageclient";
import { LspSession, type SclangClient } from "sclang-rpc";
import type { Range } from "vscode-languageserver-protocol";
import { evaluate, onClient } from "./connection";
import { DOCUMENT_URI } from "./editor/document";
import { LANGUAGE, monaco, monacoReady } from "./editor/services";

// The lenses of the LanguageServer quark call this command of its VS Code extension, with the
// URI of the document and the range of a region.
function evaluateRange(_accessor: unknown, uri: string, range: Range) {
  const model = monaco.editor.getModel(monaco.Uri.parse(uri));
  if (!model) return;
  const { start, end } = range;
  void evaluate(model.getValueInRange(new monaco.Range(start.line + 1, start.character + 1, end.line + 1, end.character + 1)));
}

/** Starts a language client over `client`, if its sclang has the LanguageServer quark, and returns the function that stops it. */
async function start(client: SclangClient): Promise<(() => Promise<void>) | undefined> {
  await monacoReady;
  if (!(await client.request("lsp.available"))) return undefined;
  const session = new LspSession(client);
  // A restarted sclang answers every LSP message with an error: one restart is enough.
  let lost = false;
  session.onLost(() => {
    if (lost) return;
    lost = true;
    switchTo(client);
  });
  const languageClient = new MonacoLanguageClient({
    name: "SuperCollider",
    clientOptions: { documentSelector: [{ language: LANGUAGE }] },
    messageTransports: { reader: session.reader, writer: session.writer },
  });
  const stop = async () => {
    // A client whose start failed throws on stop.
    if (languageClient.isRunning()) await languageClient.dispose();
    session.dispose();
  };
  try {
    await languageClient.start();
    await client.request("document.setCurrent", { uri: DOCUMENT_URI });
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}

void monacoReady.then(() => monaco.editor.registerCommand("supercollider.evaluateSelection", evaluateRange));

function warn(error: unknown): undefined {
  console.warn("language client:", error);
}

let stopCurrent: Promise<(() => Promise<void>) | undefined> = Promise.resolve(undefined);

/** Stops the language client of now, then starts one over `client`, if there is one. */
function switchTo(client: SclangClient | undefined) {
  stopCurrent = stopCurrent.then(async (stop) => {
    await stop?.().catch(warn);
    return client && !client.closed ? start(client).catch(warn) : undefined;
  });
}

onClient(switchTo);
