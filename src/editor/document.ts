import { createModelReference } from "@codingame/monaco-vscode-api/monaco";

import { monaco, monacoReady } from "./services.ts";

/** URI of the editor's document. The LanguageServer quark lists symbols only for .scd URIs. */
export const DOCUMENT_URI = "file:///untitled.scd";

const INITIAL_CODE = `"Hello from sclang".postln;

1 + 2

(
var a = 1;
a + 1
)
`;

/** The model of the editor's document, created once by the VS Code services. */
export const documentModel = monacoReady.then(
  async () =>
    await createModelReference(monaco.Uri.parse(DOCUMENT_URI), INITIAL_CODE),
);
