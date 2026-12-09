import { StatusBar } from "ui-components";

import type { ReactElement } from "react";

export const title = "Status bar";

export default function StatusBarDemo(): ReactElement {
  return (
    <div className="stack">
      <StatusBar light="on">sclang 3.14.1 · UDP 57120</StatusBar>
      <StatusBar light="waiting">sclang: connecting…</StatusBar>
      <StatusBar light="error">sclang is not connected</StatusBar>
    </div>
  );
}
