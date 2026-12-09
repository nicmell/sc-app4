import { useEffect, useState } from "react";
import { statusLight, statusText } from "sclang-rpc";

import { onStatus } from "./connection.ts";
import CodeEditor from "./editor/CodeEditor.tsx";
import PluginPanel from "./plugins/index.tsx";
import { loaderText } from "./sclang-events.ts";
import { onSclangState, sclangState } from "./sclang.ts";
import Shell from "./Shell.tsx";

import type { SclangState } from "./sclang-events.ts";
import type { ReactElement } from "react";
import type { Status } from "sclang-rpc";

export default function App(): ReactElement {
  const [status, setStatus] = useState<Status>({ state: "connecting" });
  const [sclang, setSclang] = useState<SclangState>(sclangState);
  /** Whether sclang answered once: the loader never comes back after that. */
  const [answered, setAnswered] = useState(false);

  useEffect(() => onStatus(setStatus), []);
  useEffect(() => onSclangState(setSclang), []);
  useEffect(() => {
    if (status.state === "ready") {
      setAnswered(true);
    }
  }, [status.state]);

  return (
    <Shell
      editor={<CodeEditor />}
      panel={<PluginPanel />}
      status={statusText(status)}
      light={statusLight(status)}
      loading={answered ? undefined : loaderText(sclang)}
      busy={sclang.state === "starting" || sclang.state === "running"}
    />
  );
}
