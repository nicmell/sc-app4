import * as monaco from "monaco-editor";
import editorWorkerUrl from "monaco-editor/esm/vs/editor/editor.worker.js?worker&url";
import textMateWorkerUrl from "@codingame/monaco-vscode-textmate-service-override/worker?worker&url";
import githubDark from "@shikijs/themes/github-dark";
import { MonacoVscodeApiWrapper, type MonacoVscodeApiConfig } from "monaco-languageclient/vscodeApiWrapper";
import { useWorkerFactory, Worker } from "monaco-languageclient/workerFactory";
import { registerFileSystemOverlay } from "@codingame/monaco-vscode-files-service-override";
import grammar from "../supercollider.tmLanguage.json";
import { SourceFileSystem } from "./sourceFiles";

export { monaco };

export const LANGUAGE = "supercollider";

const THEME = "GitHub Dark";

let editor: monaco.editor.ICodeEditor | undefined;

/** Sets the editor that shows the definitions of other files. */
export function setEditor(current: monaco.editor.ICodeEditor | undefined) {
  editor = current;
}

const config: MonacoVscodeApiConfig = {
  $type: "extended",
  viewsConfig: {
    $type: "EditorService",
    // The app has one editor. VS Code also opens its own document through here, for example on
    // focus: only another file, such as a definition, opens in the peek view.
    openEditorFunc: async (reference) => {
      if (!editor) return undefined;
      if (reference.object.textEditorModel?.uri.toString() === editor.getModel()?.uri.toString()) return editor;
      editor.getAction("editor.action.peekDefinition")?.run();
      return undefined;
    },
  },
  userConfiguration: {
    json: JSON.stringify({
      "workbench.colorTheme": THEME,
      "editor.minimap.enabled": false,
      "editor.wordBasedSuggestions": "off",
      "editor.definitionLinkOpensInPeek": true,
    }),
  },
  extensions: [
    {
      config: {
        name: "supercollider",
        publisher: "sc-app",
        version: "1.0.0",
        engines: { vscode: "*" },
        contributes: {
          languages: [{ id: LANGUAGE, extensions: [".scd", ".sc"], aliases: ["SuperCollider"] }],
          grammars: [{ language: LANGUAGE, scopeName: "source.supercollider", path: "./supercollider.tmLanguage.json" }],
          themes: [{ id: THEME, label: THEME, uiTheme: "vs-dark", path: "./github-dark.json" }],
        },
      },
      filesOrContents: new Map([
        ["./supercollider.tmLanguage.json", JSON.stringify(grammar)],
        ["./github-dark.json", JSON.stringify(githubDark)],
      ]),
    },
  ],
  monacoWorkerFactory: () =>
    useWorkerFactory({
      workerLoaders: {
        editorWorkerService: () => new Worker(editorWorkerUrl, { type: "module" }),
        TextMateWorker: () => new Worker(textMateWorkerUrl, { type: "module" }),
      },
    }),
};

/** Resolves once the VS Code services, the SuperCollider grammar, the theme and the class files are ready. */
export const monacoReady = new MonacoVscodeApiWrapper(config).start().then(() => {
  registerFileSystemOverlay(-1, new SourceFileSystem());
});
