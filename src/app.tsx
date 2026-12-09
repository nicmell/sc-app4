import { useEffect, useState } from "react";
import { statusText, type Status } from "sclang-rpc";
import { onStatus } from "./connection";
import CodeEditor from "./editor/code-editor";
import PluginPanel from "./plugins";
import { onSclangState, sclangState } from "./sclang";
import { loaderText, type SclangState } from "./sclang-events";
import Shell from "./shell";

export default function App() {
  const [status, setStatus] = useState<Status>({ state: "connecting" });
  const [sclang, setSclang] = useState<SclangState>(sclangState);
  /** Whether sclang answered once: the loader never comes back after that. */
  const [answered, setAnswered] = useState(false);

  useEffect(() => onStatus(setStatus), []);
  useEffect(() => onSclangState(setSclang), []);
  useEffect(() => {
    if (status.state === "ready") setAnswered(true);
  }, [status.state]);

  return (
    <Shell
      editor={<CodeEditor />}
      panel={<PluginPanel />}
      status={statusText(status)}
      loading={answered ? undefined : loaderText(sclang)}
      busy={sclang.state === "starting" || sclang.state === "running"}
    />
  );
}
