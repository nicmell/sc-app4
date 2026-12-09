import { Tokenizr } from "tokenizr";

import type { Token } from "tokenizr";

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
  const cursor = searchFrom(tokens, offset);
  // Walk the top-level bracket pairs; SC IDE matches all bracket kinds with one counter.
  let openIndex = nextOpen(tokens, 0);
  for (;;) {
    const open = tokens[openIndex];
    if (!open || open.pos >= cursor) {
      return null;
    }
    const closeIndex = matchingClose(tokens, openIndex);
    const close = tokens[closeIndex];
    if (!close) {
      return null;
    }
    const next = tokens[closeIndex + 1];
    if (close.pos >= cursor && isRegion(text, { open, close, next })) {
      return [open.pos, close.pos + 1];
    }
    openIndex = nextOpen(tokens, closeIndex);
  }
}

/** The offset that the search for a region starts from: inside the bracket that the cursor at `offset` touches. */
function searchFrom(tokens: Token[], offset: number): number {
  const typeAt = (pos: number) => tokens.find((t) => t.pos === pos)?.type;
  if (typeAt(offset - 1) === "close") {
    return offset - 1;
  }
  if (typeAt(offset) === "open") {
    return offset + 1;
  }
  return offset;
}

/** The index of the first open bracket at `from` or after, or the length of `tokens`. */
function nextOpen(tokens: Token[], from: number): number {
  let index = from;
  while (index < tokens.length && tokens[index]?.type !== "open") {
    index++;
  }
  return index;
}

/** The index of the bracket that closes the one at `openIndex`, or the length of `tokens`. */
function matchingClose(tokens: Token[], openIndex: number): number {
  let level = 0;
  for (let index = openIndex + 1; index < tokens.length; index++) {
    const type = tokens[index]?.type;
    if (type === "open") {
      level++;
    } else if (type === "close") {
      if (level === 0) {
        return index;
      }
      level--;
    }
  }
  return tokens.length;
}

/** Whether `open` and `close` delimit a region: a `(` in column 0, and its `)`, which only `;` may follow on its line. */
function isRegion(
  text: string,
  pair: { open: Token; close: Token; next: Token | undefined },
): boolean {
  const { open, close, next } = pair;
  return (
    open.text === "(" &&
    (open.pos === 0 || text[open.pos - 1] === "\n") &&
    close.text === ")" &&
    (!next ||
      next.text === ";" ||
      text.slice(close.pos, next.pos).includes("\n"))
  );
}
