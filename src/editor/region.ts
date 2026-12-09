import { Tokenizr } from "tokenizr";

// The SC IDE lexer's rules, in its order. Whitespace and comments make no tokens, and brackets inside
// strings, quoted symbols and character literals such as `$(` are no brackets.
const lexer = new Tokenizr();
lexer.rule("default", /"(?:\\[\s\S]|[^"\\])*"?/, (ctx) => ctx.accept("other"));
lexer.rule("default", /'(?:\\[^\n]?|[^'\\\n])*'?/, (ctx) =>
  ctx.accept("other"),
);
lexer.rule("default", /[([{]/, (ctx) => ctx.accept("open"));
lexer.rule("default", /[)\]}]/, (ctx) => ctx.accept("close"));
lexer.rule("default", /\s+/, (ctx) => ctx.ignore());
lexer.rule("default", /\$\\?./, (ctx) => ctx.accept("other"));
lexer.rule("default", /\/\/.*/, (ctx) => ctx.ignore());
lexer.rule("default, comment", /\/\*/, (ctx) => ctx.push("comment").ignore());
lexer.rule("comment", /\*\//, (ctx) => {
  ctx.pop();
  ctx.ignore();
});
lexer.rule("comment", /[^/*]+|[\s\S]/, (ctx) => ctx.ignore());
// An operator run can swallow "//" or "/*", as in the SC IDE lexer.
lexer.rule("default", /[+\-*/&|^%<>=]+/, (ctx) => ctx.accept("other"));
lexer.rule("default", /./, (ctx) => ctx.accept("other"));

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
  if (typeAt(offset - 1) === "close") cursor = offset - 1;
  else if (typeAt(offset) === "open") cursor = offset + 1;

  // Walk the top-level bracket pairs; SC IDE matches all bracket kinds with one counter.
  let i = 0;
  for (;;) {
    while (i < tokens.length && tokens[i].type !== "open") i++;
    if (i >= tokens.length || tokens[i].pos >= cursor) return null;
    let j = i + 1;
    for (let level = 0; j < tokens.length; j++) {
      if (tokens[j].type === "open") {
        level++;
      } else if (tokens[j].type === "close") {
        if (level === 0) break;
        level--;
      }
    }
    if (j >= tokens.length) return null;
    const open = tokens[i];
    const close = tokens[j];
    const next = tokens[j + 1];
    const isRegion =
      open.text === "(" &&
      (open.pos === 0 || text[open.pos - 1] === "\n") &&
      close.text === ")" &&
      (!next ||
        next.text === ";" ||
        text.slice(close.pos, next.pos).includes("\n"));
    if (close.pos >= cursor && isRegion) return [open.pos, close.pos + 1];
    i = j;
  }
}
