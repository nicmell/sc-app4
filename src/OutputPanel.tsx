import { useLayoutEffect, useRef } from "react";

/**
 * What sclang posts, with the stdio of sclang, or else the results and the errors of the evaluations. It scrolls to the
 * end unless the user scrolled up.
 */
export default function OutputPanel({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const atBottom = useRef(true);

  useLayoutEffect(() => {
    const pre = ref.current;
    if (pre && atBottom.current) pre.scrollTop = pre.scrollHeight;
  }, [text]);

  return (
    <pre
      ref={ref}
      className="output"
      onScroll={(event) => {
        const pre = event.currentTarget;
        atBottom.current = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 4;
      }}
    >
      {text}
    </pre>
  );
}
