import { useEffect, useState } from "react";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Spinner,
  StatusBar,
} from "ui-components";

import { onOutput } from "./output.ts";
import OutputPanel from "./OutputPanel.tsx";

import type { ReactElement, ReactNode } from "react";
import type { Status } from "sclang-rpc";
import type { StatusLight } from "ui-components";
import "./App.css";

interface ShellProps {
  readonly editor?: ReactNode;
  readonly panel?: ReactNode;
  /** The status of the connection to sclang, which the status bar shows. */
  readonly status: Status;
  /** The text of the loader that covers the editor and the plugin panel, or undefined for no loader. */
  readonly loading?: string | undefined;
  /** Whether the loader shows a spinner. */
  readonly busy?: boolean;
}

/** The text of the status bar for `status`. */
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

/** The light of the status bar for `status`: on while sclang answers, waiting while the page connects, else error. */
function statusLight(status: Status): StatusLight {
  switch (status.state) {
    case "ready":
      return "on";
    case "connecting":
      return "waiting";
    case "sclang-gone":
    case "bridge-gone":
    case "replaced":
    case "failed":
      return "error";
  }
}

/** The loader over the editor: the text of the start of sclang, with a spinner while it runs. */
function Loader({
  text,
  busy,
}: {
  readonly text: string;
  readonly busy: boolean;
}): ReactElement {
  return (
    <Empty className="loader">
      <EmptyHeader>
        {busy ? (
          <EmptyMedia>
            <Spinner />
          </EmptyMedia>
        ) : null}
        <EmptyTitle>{text}</EmptyTitle>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * The layout of the window: the editor over the output panel and the status bar, and the plugin panel on the right.
 * A drag on a handle between them resizes them, until the next reload.
 */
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
    <ResizablePanelGroup orientation="horizontal">
      <ResizablePanel defaultSize="50%" minSize="20%">
        <div className="sclang">
          <div className="sclang-split">
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel defaultSize="68%" minSize="15%">
                <div className="editor">
                  {editor}
                  {loading === undefined ? null : (
                    <Loader text={loading} busy={busy} />
                  )}
                </div>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize="32%" minSize="10%">
                <OutputPanel text={output} />
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
          <StatusBar className="status" light={statusLight(status)}>
            {statusText(status)}
          </StatusBar>
        </div>
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel defaultSize="50%" minSize="20%">
        <div className="panel">
          {panel}
          {loading === undefined ? null : <div className="loader" />}
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
