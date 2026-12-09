import { MonacoLanguageClient } from "monaco-languageclient";
import { LspSession } from "sclang-rpc";

import { onClient } from "./connection";
import { DOCUMENT_URI } from "./editor/document";
import { LANGUAGE, monacoReady } from "./editor/services";

import type { SclangClient } from "sclang-rpc";

// The language client starts once per page: a hot update of this module would start a second one.
import.meta.webpackHot?.decline();

/** Starts a language client over `client`, if its sclang has the LanguageServer quark, and returns the function that stops it. */
async function start(
  client: SclangClient,
): Promise<(() => Promise<void>) | undefined> {
  await monacoReady;
  if (!(await client.request("lsp.available"))) {
    return undefined;
  }
  const session = new LspSession(client);
  // A restarted sclang answers every LSP message with an error: one restart is enough.
  let lost = false;
  session.onLost(() => {
    if (lost) {
      return;
    }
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
    if (languageClient.isRunning()) {
      await languageClient.dispose();
    }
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

let stopCurrent: Promise<(() => Promise<void>) | undefined> =
  Promise.resolve(undefined);

/** Stops the language client of now, then starts one over `client`, if there is one. */
function switchTo(client: SclangClient | undefined) {
  stopCurrent = stopCurrent.then(async (stop) => {
    await stop?.().catch(warn);
    return client && !client.closed
      ? await start(client).catch(warn)
      : undefined;
  });
}

onClient(switchTo);
