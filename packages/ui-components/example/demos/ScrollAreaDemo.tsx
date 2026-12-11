import { ScrollArea } from "ui-components";

import type { ReactElement } from "react";

export const title = "Scroll area";

const LINES = Array.from(
  { length: 30 },
  (_, index) => `line ${String(index + 1)}`,
);

export default function ScrollAreaDemo(): ReactElement {
  return (
    <ScrollArea className="wide scroll">
      {LINES.map((line) => (
        <p key={line} className="line">
          {line}
        </p>
      ))}
    </ScrollArea>
  );
}
