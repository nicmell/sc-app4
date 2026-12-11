import { createModelReference } from "@codingame/monaco-vscode-api/monaco";
import { errorMessage } from "sclang-rpc";

import {
  createSaver,
  loadStore,
  SAVE_DELAY,
  saveStore,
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

/** The saver of the text of the editor, in snippet.scd. */
const snippetSaver = createSaver(async (text) => {
  try {
    await saveStore("snippet", text);
  } catch (error) {
    appendOutput(
      `ERROR: cannot save the text of the editor: ${errorMessage(error)}\n`,
    );
  }
}, SAVE_DELAY);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    void snippetSaver.flush();
  }
});

/** The text of snippet.scd, or null without one. */
async function savedText(): Promise<string | null> {
  try {
    return await loadStore("snippet");
  } catch (error) {
    appendOutput(
      `ERROR: cannot read the saved text of the editor: ${errorMessage(error)}\n`,
    );
    return null;
  }
}

/**
 * The model of the editor's document, created once by the VS Code services, with the saved text or the first text.
 * Each change of its text goes to the saver.
 */
export const documentModel = (async () => {
  const [text] = await Promise.all([savedText(), monacoReady]);
  const reference = await createModelReference(
    monaco.Uri.parse(DOCUMENT_URI),
    text ?? INITIAL_CODE,
  );
  const model = reference.object.textEditorModel;
  if (!model) {
    throw new Error(`the editor has no model for ${DOCUMENT_URI}`);
  }
  model.onDidChangeContent(() => {
    snippetSaver.save(model.getValue());
  });
  return reference;
})();
