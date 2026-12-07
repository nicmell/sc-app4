import { MonacoLanguageClient } from "monaco-languageclient";
import { LspSession, type SclangClient } from "sclang-rpc";
import { connection, onClient } from "./connection";
import { DOCUMENT_URI } from "./editor/document";
import { LANGUAGE, monacoReady } from "./editor/services";

/** The capabilities of the LanguageServer quark that the editor uses: docs/app.md. */
const CAPABILITIES = {
  textDocumentSync: { openClose: true, change: 1 },
  completionProvider: { triggerCharacters: [".", "(", "~"], resolveProvider: false, completionItem: { labelDetailsSupport: true } },
  hoverProvider: true,
  signatureHelpProvider: { triggerCharacters: ["("], retriggerCharacters: [","] },
  documentSymbolProvider: true,
  foldingRangeProvider: true,
};

// The language client starts once per page: a hot update of this module would start a second one.
import.meta.webpackHot?.decline();

/**
 * Starts a language client over `client` and the channel of the language server of the bridge, if the bridge has that
 * channel and sclang has the LanguageServer quark, and returns the function that stops it.
 */
async function start(client: SclangClient): Promise<(() => Promise<void>) | undefined> {
  await monacoReady;
  const bridge = window.__SCLANG_RPC__;
  if (!bridge || !("url" in bridge) || bridge.lspPort === undefined) return undefined;
  if (!(await client.request("lsp.available"))) return undefined;
  const channel = connection.lspChannel();
  if (!channel) return undefined;
  const session = new LspSession(client, channel, { port: bridge.lspPort, capabilities: CAPABILITIES });
  // A recompile or a new sclang closes the channel: one restart is enough.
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
