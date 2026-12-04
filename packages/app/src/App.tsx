import { useEffect, useState } from "react";
import { onStatus, type Status } from "./connection";
import CodeEditor from "./editor/CodeEditor";
import OutputPanel from "./OutputPanel";
import PluginPanel from "./plugins";
import { onOutput } from "./output";
import "./App.css";

function statusText(status: Status): string {
  switch (status.state) {
    case "connecting":
      return "sclang: connecting…";
    case "ready":
      return `sclang ${status.info.version} · UDP ${status.info.langPort}`;
    case "sclang-gone":
      return "sclang is not connected";
    case "bridge-gone":
      return `cannot reach the bridge at ${status.url}`;
    case "replaced":
      return "another window took the bridge: reload to take it back";
    case "failed":
      return `error: ${status.message}`;
  }
}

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
