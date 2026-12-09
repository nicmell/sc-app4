import { updateUserConfiguration } from "@codingame/monaco-vscode-configuration-service-override";
import githubDark from "@shikijs/themes/github-dark";
import githubLight from "@shikijs/themes/github-light";
import {
  getEnhancedMonacoEnvironment,
  MonacoVscodeApiWrapper,
} from "monaco-languageclient/vscodeApiWrapper";

import grammar from "./supercollider.tmLanguage.json";

import type * as monaco from "monaco-editor";
import type { MonacoVscodeApiConfig } from "monaco-languageclient/vscodeApiWrapper";

// The VS Code services start once per page: a hot update of this module would start them again.
import.meta.webpackHot?.decline();

export const LANGUAGE = "supercollider";

const DARK_THEME = "GitHub Dark";
const LIGHT_THEME = "GitHub Light";

/**
 * The settings of VS Code, with the theme of the color scheme of the page. The sheet of ui-components gives
 * `<html>` its `color-scheme`: that of its class, else that of the system.
 */
function editorSettings(): string {
  const dark =
    getComputedStyle(document.documentElement).colorScheme === "dark";
  return JSON.stringify({
    "workbench.colorTheme": dark ? DARK_THEME : LIGHT_THEME,
    "editor.minimap.enabled": false,
    "editor.wordBasedSuggestions": "off",
  });
}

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
  userConfiguration: { json: editorSettings() },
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
              id: DARK_THEME,
              label: DARK_THEME,
              uiTheme: "vs-dark",
              path: "./github-dark.json",
            },
            {
              id: LIGHT_THEME,
              label: LIGHT_THEME,
              uiTheme: "vs",
              path: "./github-light.json",
            },
          ],
        },
      },
      filesOrContents: new Map([
        ["./supercollider.tmLanguage.json", JSON.stringify(grammar)],
        ["./github-dark.json", JSON.stringify(githubDark)],
        ["./github-light.json", JSON.stringify(githubLight)],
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

/** Resolves once the VS Code services, the SuperCollider grammar and the themes are ready. */
export const monacoReady = new MonacoVscodeApiWrapper(config).start();

/**
 * Gives the editor the theme of the color scheme of the page again, when the system or the class of `<html>` changes
 * it.
 */
async function followColorScheme(): Promise<void> {
  try {
    await monacoReady;
  } catch {
    // The editor that waits for monacoReady shows its failure.
    return;
  }
  const follow = async () => {
    try {
      await updateUserConfiguration(editorSettings());
    } catch (error) {
      console.error(error);
    }
  };
  const listener = () => {
    void follow();
  };
  globalThis
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", listener);
  new MutationObserver(listener).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  // The scheme can change while the services start, before the listeners.
  listener();
}

void followColorScheme();

export * as monaco from "monaco-editor";
