import { Alert, AlertDescription, AlertTitle } from "ui-components";

import type { ReactElement } from "react";

export const title = "Alert";

export default function AlertDemo(): ReactElement {
  return (
    <div className="stack">
      <Alert>
        <AlertTitle>X/Y</AlertTitle>
        <AlertDescription>
          x/y scoping with one channel only; y will be a constant 0
        </AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <AlertTitle>The plugin example failed</AlertTitle>
        <AlertDescription>cannot load its library</AlertDescription>
      </Alert>
    </div>
  );
}
