import { createModelReference } from "@codingame/monaco-vscode-api/monaco";
import { errorMessage } from "sclang-rpc";

import {
  createSaver,
  loadStore,
  openStore,
  SAVE_DELAY,
  saveStore,
  setStoreAside,
} from "../layout/store.ts";
import { appendOutput } from "../output.ts";

import { monaco, monacoReady } from "./services.ts";

/** URI of the editor's document. The LanguageServer quark lists symbols only for .scd URIs. */
export const DOCUMENT_URI = "file:///untitled.scd";

const INITIAL_CODE = `"Hello from sclang".postln;

1 + 2

(
var a = 1;
a + 1
)

(
s.waitForBoot {
    SynthDef(\\sine, { |freq = 440, amp = 0.1, pan = 0, gate = 1|
        var env = EnvGen.kr(Env.asr(0.01, 1, 0.1), gate);
        Out.ar(0, Pan2.ar(SinOsc.ar(freq), pan, amp) * env)
    }).add;
    s.sync;
    ~freq = Bus.control(s, 1).set(440);
    ~pan = Bus.control(s, 1).set(0);
    ~gate = Bus.control(s, 1).set(1);
    ~sine = Synth(\\sine, [freq: ~freq.asMap, pan: ~pan.asMap, gate: ~gate.asMap]);
};
)
`;

/** Writes `text` to snippet.scd, and shows a failure in the output. */
async function writeSnippet(text: string): Promise<void> {
  try {
    await saveStore("snippet", text);
  } catch (error) {
    appendOutput(
      `ERROR: cannot save the text of the editor: ${errorMessage(error)}\n`,
    );
  }
}

/** The text of snippet.scd, read once per page. */
const stored = openStore(
  "snippet",
  {
    load: async () => await loadStore("snippet"),
    setAside: async () => {
      await setStoreAside("snippet");
    },
    save: writeSnippet,
  },
  (text) => text,
);

/**
 * The model of the editor's document, created once by the VS Code services, with the saved text or the first text.
 * Each change of its text goes to the one saver of the page, unless the store answers no write.
 */
export const documentModel = (async () => {
  const [{ value, error, write }] = await Promise.all([stored, monacoReady]);
  if (error !== undefined) {
    appendOutput(`ERROR: ${error}\n`);
  }
  const reference = await createModelReference(
    monaco.Uri.parse(DOCUMENT_URI),
    value ?? INITIAL_CODE,
  );
  const model = reference.object.textEditorModel;
  if (!model) {
    throw new Error(`the editor has no model for ${DOCUMENT_URI}`);
  }
  if (write) {
    const saver = createSaver(write, SAVE_DELAY);
    model.onDidChangeContent(() => {
      saver.save(model.getValue());
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        void saver.flush();
      }
    });
  }
  return reference;
})();
