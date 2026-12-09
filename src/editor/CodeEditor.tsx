import { useEffect, useRef } from "react";

import { evaluate, stop } from "../connection.ts";

import { documentModel } from "./document.ts";
import { regionAt } from "./region.ts";
import { monaco, setEditor } from "./services.ts";

import type { ReactElement } from "react";

/**
 * The code that Cmd+Enter evaluates, as in SC IDE: the selection, else the region around the cursor, else its line.
 * `isLine` tells the last case, whose flash covers the whole line.
 */
function evaluationRange(
  model: monaco.editor.ITextModel,
  selection: monaco.Selection,
): { range: monaco.IRange; isLine: boolean } {
  if (!selection.isEmpty()) {
    return { range: selection, isLine: false };
  }
  const position = selection.getPosition();
  const region = regionAt(model.getValue(), model.getOffsetAt(position));
  if (region) {
    const range = monaco.Range.fromPositions(
      model.getPositionAt(region[0]),
      model.getPositionAt(region[1]),
    );
    return { range, isLine: false };
  }
  const line = position.lineNumber;
  const range = new monaco.Range(line, 1, line, model.getLineMaxColumn(line));
  return { range, isLine: true };
}

function addActions(editor: monaco.editor.IStandaloneCodeEditor) {
  editor.addAction({
    id: "sclang.evaluate",
    label: "Evaluate",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
    run: (target) => {
      const model = target.getModel();
      const selection = target.getSelection();
      if (!model || !selection) {
        return;
      }
      const { range, isLine } = evaluationRange(model, selection);
      const code = model.getValueInRange(range);
      if (code.trim() === "") {
        return;
      }
      void evaluate(code);
      const flash = target.createDecorationsCollection([
        { range, options: { className: "eval-flash", isWholeLine: isLine } },
      ]);
      setTimeout(() => {
        flash.clear();
      }, 200);
    },
  });
  editor.addAction({
    id: "sclang.stop",
    label: "Stop",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period],
    run: stop,
  });
}

export default function CodeEditor(): ReactElement {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let editor: monaco.editor.IStandaloneCodeEditor | undefined;
    let unmounted = false;
    const mount = async () => {
      try {
        const reference = await documentModel;
        if (unmounted || !container.current) {
          return;
        }
        editor = monaco.editor.create(container.current, {
          model: reference.object.textEditorModel,
          automaticLayout: true,
          minimap: { enabled: false },
          // The panel of the split around the editor clips what overflows it, such as a hover.
          fixedOverflowWidgets: true,
        });
        addActions(editor);
        setEditor(editor);
      } catch (error) {
        console.error(error);
      }
    };
    void mount();
    return () => {
      unmounted = true;
      if (editor) {
        setEditor(undefined);
      }
      editor?.dispose();
    };
  }, []);

  return <div ref={container} className="code-editor" />;
}
