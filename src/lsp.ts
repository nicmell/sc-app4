import { MonacoLanguageClient } from "monaco-languageclient";
import { LspSession } from "sclang-rpc";

import { onClient } from "./connection.ts";
import { DOCUMENT_URI, documentModel } from "./editor/document.ts";
import { LANGUAGE } from "./editor/services.ts";

import type { SclangClient } from "sclang-rpc";

// The language client starts once per page: a hot update of this module would start a second one.
import.meta.webpackHot?.decline();

/** Stops a language client. */
type Stop = () => Promise<void>;

/** Starts a language client over `client`, if its sclang has the LanguageServer quark, and returns the function that stops it. */
async function start(client: SclangClient): Promise<Stop | undefined> {
  // document.setCurrent before the model exists gets "no such document", and the client stops for the page.
  await documentModel;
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

function warn(error: unknown): void {
  console.warn("language client:", error);
}

/** Waits for `previous`, the switch before, and stops its language client. Then starts one over `client`, if there is one. */
async function restart(
  previous: Promise<Stop | undefined>,
  client: SclangClient | undefined,
): Promise<Stop | undefined> {
  const stop = await previous;
  try {
    await stop?.();
  } catch (error) {
    warn(error);
  }
  if (!client || client.closed) {
    return undefined;
  }
  try {
    return await start(client);
  } catch (error) {
    warn(error);
    return undefined;
  }
}

/** The stop function of the language client of now, once the last switch ends. */
let current: Promise<Stop | undefined> = Promise.resolve(undefined);

/** Stops the language client of now, then starts one over `client`, if there is one. */
function switchTo(client: SclangClient | undefined): void {
  current = restart(current, client);
}

onClient(switchTo);
