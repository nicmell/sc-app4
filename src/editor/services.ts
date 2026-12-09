import {
  getEnhancedMonacoEnvironment,
  MonacoVscodeApiWrapper,
} from "monaco-languageclient/vscodeApiWrapper";

import grammar from "./supercollider.tmLanguage.json";
import { THEME, tokenTheme } from "./theme.ts";

import type * as monaco from "monaco-editor";
import type { MonacoVscodeApiConfig } from "monaco-languageclient/vscodeApiWrapper";

// The VS Code services start once per page: a hot update of this module would start them again.
import.meta.webpackHot?.decline();

export const LANGUAGE = "supercollider";

/** The tokens of the sheet of ui-components, which main.tsx loads before the services start. */
const tokens = getComputedStyle(document.documentElement);

let editor: monaco.editor.ICodeEditor | undefined;

/** Sets the editor of the app, which VS Code opens for its own document. */
export function setEditor(
  current: monaco.editor.ICodeEditor | undefined,
): void {
  editor = current;
}

const config: MonacoVscodeApiConfig = {
  $type: "extended",
  viewsConfig: {
    $type: "EditorService",
    // The app has one editor. VS Code also opens its own document through here, for example on focus.
    // rslint-disable-next-line @typescript-eslint/require-await -- OpenEditor returns a promise, and the editor is at hand.
    openEditorFunc: async (reference) =>
      editor &&
      reference.object.textEditorModel.uri.toString() ===
        editor.getModel()?.uri.toString()
        ? editor
        : undefined,
  },
  userConfiguration: {
    json: JSON.stringify({
      "workbench.colorTheme": THEME,
      "editor.minimap.enabled": false,
      "editor.wordBasedSuggestions": "off",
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
          languages: [
            {
              id: LANGUAGE,
              extensions: [".scd", ".sc"],
              aliases: ["SuperCollider"],
            },
          ],
          grammars: [
            {
              language: LANGUAGE,
              scopeName: "source.supercollider",
              path: "./supercollider.tmLanguage.json",
            },
          ],
          themes: [
            {
              id: THEME,
              label: THEME,
              uiTheme: "vs-dark",
              path: "./theme.json",
            },
          ],
        },
      },
      filesOrContents: new Map([
        ["./supercollider.tmLanguage.json", JSON.stringify(grammar)],
        [
          "./theme.json",
          JSON.stringify(
            tokenTheme((property) => tokens.getPropertyValue(property)),
          ),
        ],
      ]),
    },
  ],
  // Rspack bundles a worker only from `new Worker(new URL(...))`, not from the URL that useWorkerFactory hands to Monaco.
  monacoWorkerFactory: () => {
    getEnhancedMonacoEnvironment().getWorker = (_workerId, label) => {
      if (label === "editorWorkerService") {
        return new Worker(
          new URL(
            "monaco-editor/esm/vs/editor/editor.worker.js",
            import.meta.url,
          ),
        );
      }
      if (label === "TextMateWorker") {
        return new Worker(
          new URL(
            "@codingame/monaco-vscode-textmate-service-override/worker",
            import.meta.url,
          ),
        );
      }
      throw new Error(`no worker for ${label}`);
    };
  },
};

/** Resolves once the VS Code services, the SuperCollider grammar and the theme are ready. */
export const monacoReady = new MonacoVscodeApiWrapper(config).start();

export * as monaco from "monaco-editor";
