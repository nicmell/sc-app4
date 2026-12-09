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
import type { StatusLight } from "ui-components";
import "./App.css";

interface ShellProps {
  readonly editor?: ReactNode;
  readonly panel?: ReactNode;
  readonly status: string;
  readonly light: StatusLight;
  /** The text of the loader that covers the editor and the plugin panel, or undefined for no loader. */
  readonly loading?: string | undefined;
  /** Whether the loader shows a spinner. */
  readonly busy?: boolean;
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
  light,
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
          <StatusBar className="status" light={light}>
            {status}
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
