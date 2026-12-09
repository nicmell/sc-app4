import { LogView } from "ui-components";

import { clearOutput } from "./output.ts";

import type { ReactElement } from "react";

/** The results and the errors of the evaluations, at their end unless the user scrolled up, with a Clear button. */
export default function OutputPanel({
  text,
}: {
  readonly text: string;
}): ReactElement {
  return <LogView className="output" text={text} onClear={clearOutput} />;
}
