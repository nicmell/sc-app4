import { useLayoutEffect, useRef } from "react";

export default function PostWindow({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const atBottom = useRef(true);

  useLayoutEffect(() => {
    const pre = ref.current;
    if (pre && atBottom.current) pre.scrollTop = pre.scrollHeight;
  }, [text]);

  return (
    <pre
      ref={ref}
      className="post"
      onScroll={(event) => {
        const pre = event.currentTarget;
        atBottom.current = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 4;
      }}
    >
      {text}
    </pre>
  );
}
