import * as monaco from "monaco-editor";
import editorWorkerUrl from "monaco-editor/esm/vs/editor/editor.worker.js?worker&url";
import textMateWorkerUrl from "@codingame/monaco-vscode-textmate-service-override/worker?worker&url";
import githubDark from "@shikijs/themes/github-dark";
import { MonacoVscodeApiWrapper, type MonacoVscodeApiConfig } from "monaco-languageclient/vscodeApiWrapper";
import { useWorkerFactory, Worker } from "monaco-languageclient/workerFactory";
import grammar from "../supercollider.tmLanguage.json";

export { monaco };

export const LANGUAGE = "supercollider";

const THEME = "GitHub Dark";

const config: MonacoVscodeApiConfig = {
  $type: "extended",
  viewsConfig: { $type: "EditorService" },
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

/** Resolves once the VS Code services, the SuperCollider grammar and the theme are ready. */
export const monacoReady = new MonacoVscodeApiWrapper(config).start();
