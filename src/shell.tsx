import { useEffect, useState } from "react";

import OutputPanel from "./output-panel.tsx";
import { onOutput } from "./output.ts";

import type { ReactElement, ReactNode } from "react";
import "./app.css";

interface ShellProps {
  readonly editor?: ReactNode;
  readonly panel?: ReactNode;
  readonly status: string;
  /** The text of the loader that covers the editor and the plugin panel, or undefined for no loader. */
  readonly loading?: string | undefined;
  /** Whether the loader shows a spinner. */
  readonly busy?: boolean;
}

/** The layout of the window: the editor over the output panel and the status bar, and the plugin panel on the right. */
export default function Shell({
  editor,
  panel,
  status,
  loading,
  busy = false,
}: ShellProps): ReactElement {
  const [output, setOutput] = useState("");
  useEffect(() => onOutput(setOutput), []);
  return (
    <div className="app">
      <div className="sclang">
        <div className="editor">
          {editor}
          {loading !== undefined && (
            <div className="loader">
              {busy ? <span className="spinner" /> : null}
              {loading}
            </div>
          )}
        </div>
        <OutputPanel text={output} />
        <div className="status">{status}</div>
      </div>
      <div className="panel">
        {panel}
        {loading !== undefined && <div className="loader" />}
      </div>
    </div>
  );
}
