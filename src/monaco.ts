import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { loader } from "@monaco-editor/react";
import { createHighlighterCore, type LanguageRegistration } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import { shikiToMonaco } from "@shikijs/monaco";
import grammar from "../supercollider.tmLanguage.json";

export const THEME = "github-dark";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
loader.config({ monaco });

/** Resolves once the SuperCollider language and the Shiki theme are registered in Monaco. */
export const monacoReady = (async () => {
  const highlighter = await createHighlighterCore({
    themes: [import("@shikijs/themes/github-dark")],
    langs: [{ ...(grammar as unknown as LanguageRegistration), name: "supercollider" }],
    engine: createOnigurumaEngine(import("shiki/wasm")),
  });
  monaco.languages.register({ id: "supercollider", extensions: [".scd", ".sc"] });
  shikiToMonaco(highlighter, monaco);
})();
