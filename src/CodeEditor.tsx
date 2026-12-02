import { useEffect, useRef } from "react";
import { createModelReference } from "@codingame/monaco-vscode-api/monaco";
import { monaco, monacoReady, setEditor } from "./monaco";
import { regionAt } from "./region";
import { evalCode, stopMain } from "./sclang";

const INITIAL_CODE = `"Hello from sclang".postln;

1 + 2

(
var a = 1;
a + 1
)
`;

/** URI of the editor's document. The LanguageServer quark lists symbols only for .scd URIs. */
export const DOCUMENT_URI = "file:///untitled.scd";

/** The editor's model, created once by the VS Code services. */
const modelReady = monacoReady.then(() => createModelReference(monaco.Uri.parse(DOCUMENT_URI), INITIAL_CODE));

function addActions(editor: monaco.editor.IStandaloneCodeEditor) {
  editor.addAction({
    id: "sclang.evaluate",
    label: "Evaluate",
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
  // The app has no editor for other files, so F12 shows the definition in the peek view.
  editor.addCommand(monaco.KeyCode.F12, () => editor.trigger("keyboard", "editor.action.peekDefinition", null));
  editor.addAction({
    id: "sclang.stop",
    label: "Stop",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period],
    run: () => {
      stopMain().catch(console.error);
    },
  });
}

export default function CodeEditor() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let editor: monaco.editor.IStandaloneCodeEditor | undefined;
    let unmounted = false;
    modelReady
      .then((reference) => {
        if (unmounted || !container.current) return;
        editor = monaco.editor.create(container.current, {
          model: reference.object.textEditorModel,
          automaticLayout: true,
          minimap: { enabled: false },
        });
        addActions(editor);
        setEditor(editor);
      })
      .catch(console.error);
    return () => {
      unmounted = true;
      if (editor) setEditor(undefined);
      editor?.dispose();
    };
  }, []);

  return <div ref={container} className="code-editor" />;
}
