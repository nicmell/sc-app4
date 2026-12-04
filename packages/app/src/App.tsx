import { useEffect, useState } from "react";
import { statusText, type Status } from "sc-app-plugin";
import { onStatus } from "./connection";
import CodeEditor from "./editor/CodeEditor";
import OutputPanel from "./OutputPanel";
import PluginPanel from "./plugins";
import { onOutput } from "./output";
import "./App.css";

export default function App() {
  const [status, setStatus] = useState<Status>({ state: "connecting" });
  const [output, setOutput] = useState("");

  useEffect(() => onStatus(setStatus), []);
  useEffect(() => onOutput(setOutput), []);

  return (
    <div className="app">
      <div className="sclang">
        <div className="editor">
          <CodeEditor />
        </div>
        <OutputPanel text={output} />
        <div className="status">{statusText(status)}</div>
      </div>
      <div className="panel">
        <PluginPanel />
      </div>
    </div>
  );
}
