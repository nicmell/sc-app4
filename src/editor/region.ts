import { Tokenizr } from "tokenizr";

// The SC IDE lexer's rules, in its order. Whitespace and comments make no tokens, and brackets inside
// strings, quoted symbols and character literals such as `$(` are no brackets.
const lexer = new Tokenizr();
lexer.rule("default", /"(?:\\[\s\S]|[^"\\])*"?/u, (context) =>
  context.accept("other"),
);
lexer.rule("default", /'(?:\\[^\n]?|[^'\\\n])*'?/u, (context) =>
  context.accept("other"),
);
lexer.rule("default", /[([{]/u, (context) => context.accept("open"));
lexer.rule("default", /[)\]}]/u, (context) => context.accept("close"));
lexer.rule("default", /\s+/u, (context) => context.ignore());
lexer.rule("default", /\$\\?./u, (context) => context.accept("other"));
lexer.rule("default", /\/\/.*/u, (context) => context.ignore());
lexer.rule("default, comment", /\/\*/u, (context) =>
  context.push("comment").ignore(),
);
lexer.rule("comment", /\*\//u, (context) => {
  context.pop();
  context.ignore();
});
lexer.rule("comment", /[^/*]+|[\s\S]/u, (context) => context.ignore());
// An operator run can swallow "//" or "/*", as in the SC IDE lexer.
lexer.rule("default", /[+\-*/&|^%<>=]+/u, (context) => context.accept("other"));
lexer.rule("default", /./u, (context) => context.accept("other"));

/**
 * The SC IDE region around `offset` in `text`, as [start, end) offsets, or null. A region is a `(`
 * in column 0 and its matching `)`, which only `;` may follow on its line. Same rule as
 * `ScCodeEditor::currentRegion` in SC IDE 3.14.
 */
export function regionAt(
  text: string,
  offset: number,
): [number, number] | null {
  // Token.column counts a tab as up to 8 columns, and Monaco counts it as 1: use Token.pos only.
  const tokens = lexer
    .input(text)
    .tokens()
    .filter((t) => t.type !== "EOF");
  const typeAt = (pos: number) => tokens.find((t) => t.pos === pos)?.type;
  let cursor = offset;
  if (typeAt(offset - 1) === "close") {
    cursor = offset - 1;
  } else if (typeAt(offset) === "open") {
    cursor = offset + 1;
  }

  // Walk the top-level bracket pairs; SC IDE matches all bracket kinds with one counter.
  let openIndex = 0;
  for (;;) {
    while (openIndex < tokens.length && tokens[openIndex]?.type !== "open") {
      openIndex++;
    }
    const open = tokens[openIndex];
    if (!open || open.pos >= cursor) {
      return null;
    }
    let closeIndex = openIndex + 1;
    for (let level = 0; closeIndex < tokens.length; closeIndex++) {
      const type = tokens[closeIndex]?.type;
      if (type === "open") {
        level++;
      } else if (type === "close") {
        if (level === 0) {
          break;
        }
        level--;
      }
    }
    const close = tokens[closeIndex];
    if (!close) {
      return null;
    }
    const next = tokens[closeIndex + 1];
    const isRegion =
      open.text === "(" &&
      (open.pos === 0 || text[open.pos - 1] === "\n") &&
      close.text === ")" &&
      (!next ||
        next.text === ";" ||
        text.slice(close.pos, next.pos).includes("\n"));
    if (close.pos >= cursor && isRegion) {
      return [open.pos, close.pos + 1];
    }
    openIndex = closeIndex;
  }
}
