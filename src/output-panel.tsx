import { useLayoutEffect, useRef } from "react";

import type { ReactElement } from "react";

/** The results and the errors of the evaluations, scrolled to the end unless the user scrolled up. */
export default function OutputPanel({
  text,
}: {
  readonly text: string;
}): ReactElement {
  const ref = useRef<HTMLPreElement>(null);
  const atBottom = useRef(true);

  useLayoutEffect(() => {
    const pre = ref.current;
    if (pre && atBottom.current) {
      pre.scrollTop = pre.scrollHeight;
    }
  }, [text]);

  return (
    <pre
      ref={ref}
      className="output"
      onScroll={(event) => {
        const pre = event.currentTarget;
        atBottom.current =
          pre.scrollHeight - pre.scrollTop - pre.clientHeight < 4;
      }}
    >
      {text}
    </pre>
  );
}
