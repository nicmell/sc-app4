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
      const position = selection.getPosition();
      const region = selection.isEmpty() ? regionAt(model.getValue(), model.getOffsetAt(position)) : null;
      const isLine = selection.isEmpty() && !region;
      const line = position.lineNumber;
      const range = region
        ? monaco.Range.fromPositions(model.getPositionAt(region[0]), model.getPositionAt(region[1]))
        : isLine
          ? new monaco.Range(line, 1, line, model.getLineMaxColumn(line))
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
