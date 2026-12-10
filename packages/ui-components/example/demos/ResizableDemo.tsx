import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "ui-components";

import type { ReactElement } from "react";

export const title = "Resizable";

export default function ResizableDemo(): ReactElement {
  return (
    <div className="split">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize="50%">
          <ResizablePanelGroup orientation="vertical">
            <ResizablePanel defaultSize="68%">
              <div className="pane">Editor</div>
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel defaultSize="32%">
              <div className="pane">Output</div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize="50%">
          <div className="pane">Plugins</div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
