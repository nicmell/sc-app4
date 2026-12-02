import { useEffect, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import { monacoReady, THEME } from "./monaco";
import { regionAt } from "./region";
import { evalCode, stopMain } from "./sclang";

const INITIAL_CODE = `"Ciao da sclang".postln;

1 + 2

(
var a = 1;
a + 1
)
`;

const onMount: OnMount = (editor, monaco) => {
  editor.addAction({
    id: "sclang.evaluate",
    label: "Valuta",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
    run: (target) => {
      const model = target.getModel();
      const selection = target.getSelection();
      if (!model || !selection) return;
      const { lineNumber, column } = selection.getPosition();
      const region = selection.isEmpty()
        ? regionAt(model.getLinesContent(), { line: lineNumber - 1, column: column - 1 })
        : null;
      const isLine = selection.isEmpty() && !region;
      const range = region
        ? new monaco.Range(region.start.line + 1, region.start.column + 1, region.end.line + 1, region.end.column + 1)
        : isLine
          ? new monaco.Range(lineNumber, 1, lineNumber, model.getLineMaxColumn(lineNumber))
          : selection;
      const code = model.getValueInRange(range);
      if (code.trim() === "") return;
      evalCode(code).catch(console.error);
      const flash = target.createDecorationsCollection([
        { range, options: { className: "eval-flash", isWholeLine: isLine } },
      ]);
      setTimeout(() => flash.clear(), 200);
    },
  });
  editor.addAction({
    id: "sclang.stop",
    label: "Ferma",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period],
    run: () => {
      stopMain().catch(console.error);
    },
  });
};

export default function CodeEditor() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    monacoReady.catch(console.error).then(() => setReady(true));
  }, []);

  if (!ready) return null;
  return (
    <Editor
      height="100%"
      defaultLanguage="supercollider"
      defaultValue={INITIAL_CODE}
      theme={THEME}
      options={{ automaticLayout: true, minimap: { enabled: false } }}
      onMount={onMount}
    />
  );
}
