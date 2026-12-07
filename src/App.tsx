import { useEffect, useState } from "react";
import { statusText, type Status } from "sclang-rpc";
import { connection, onStatus } from "./connection";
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
        <div className="statusbar">
          <div className="status">{statusText(status)}</div>
          <SclangButton status={status} />
        </div>
      </div>
      <div className="panel">
        <PluginPanel />
      </div>
    </div>
  );
}

/** The button that starts sclang once it stopped, and stops it while it runs. */
function SclangButton({ status }: { status: Status }) {
  if (status.state === "stopped") {
    return (
      <button type="button" onClick={() => connection.start()}>
        Start sclang
      </button>
    );
  }
  if (status.state === "starting" || status.state === "ready" || status.state === "sclang-gone") {
    return (
      <button type="button" onClick={() => connection.stop()}>
        Stop sclang
      </button>
    );
  }
  return null;
}
