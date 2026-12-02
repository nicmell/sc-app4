/** A position in the text: zero-based line, and the index of the character right of the cursor. */
export interface Position {
  line: number;
  column: number;
}

interface Token {
  line: number;
  column: number;
  kind: "open" | "close" | "other";
  /** The character of a one-character token, or "". */
  char: string;
}

const OPERATOR = /[+\-*/&|^%<>=]/;

/**
 * Code tokens of `lines`, split like the SC IDE lexer splits them: whitespace and comments are no
 * tokens, and brackets inside strings, quoted symbols and character literals such as `$(` are no
 * brackets.
 */
function tokenize(lines: string[]): Token[] {
  const tokens: Token[] = [];
  let inString = false;
  let commentDepth = 0;
  lines.forEach((text, line) => {
    const push = (column: number, length: number, kind: Token["kind"] = "other") =>
      tokens.push({ line, column, kind, char: length === 1 ? text[column] : "" });
    let i = 0;
    while (i < text.length) {
      if (commentDepth > 0) {
        const start = text.indexOf("/*", i);
        const end = text.indexOf("*/", i);
        if (start === -1 && end === -1) break;
        if (start !== -1 && (end === -1 || start < end)) {
          commentDepth++;
          i = start + 2;
        } else {
          commentDepth--;
          i = end + 2;
        }
      } else if (inString) {
        while (i < text.length) {
          const c = text[i++];
          if (c === "\\") i++;
          else if (c === '"') {
            push(i - 1, 1);
            inString = false;
            break;
          }
        }
      } else {
        const c = text[i];
        if (c === '"') {
          push(i++, 1);
          inString = true;
        } else if (c === "'") {
          // A quoted symbol ends at its closing quote or at the end of the line.
          push(i++, 1);
          while (i < text.length) {
            const d = text[i++];
            if (d === "\\") i++;
            else if (d === "'") {
              push(i - 1, 1);
              break;
            }
          }
        } else if ("([{".includes(c)) {
          push(i++, 1, "open");
        } else if (")]}".includes(c)) {
          push(i++, 1, "close");
        } else if (/\s/.test(c)) {
          i++;
        } else if (c === "$" && i + 1 < text.length) {
          const length = text[i + 1] === "\\" && i + 2 < text.length ? 3 : 2;
          push(i, length);
          i += length;
        } else if (text.startsWith("//", i)) {
          break;
        } else if (text.startsWith("/*", i)) {
          commentDepth = 1;
          i += 2;
        } else if (OPERATOR.test(c)) {
          // An operator run can swallow "//" or "/*", as in the SC IDE lexer.
          const start = i;
          while (i < text.length && OPERATOR.test(text[i])) i++;
          push(start, i - start);
        } else {
          push(i++, 1);
        }
      }
    }
  });
  return tokens;
}

const before = (a: Position, b: Position) => a.line < b.line || (a.line === b.line && a.column < b.column);

/**
 * The SC IDE region around `cursor`, with `end` right after the closing bracket, or null. A region
 * is a `(` in column 0 and its matching `)`, which only `;` may follow on its line. Same rule as
 * `ScCodeEditor::currentRegion` in SC IDE 3.14.
 */
export function regionAt(lines: string[], cursor: Position): { start: Position; end: Position } | null {
  const tokens = tokenize(lines);
  const kindAt = (line: number, column: number) =>
    tokens.find((t) => t.line === line && t.column === column)?.kind;
  let position = cursor;
  if (cursor.column > 0 && kindAt(cursor.line, cursor.column - 1) === "close") {
    position = { line: cursor.line, column: cursor.column - 1 };
  } else if (kindAt(cursor.line, cursor.column) === "open") {
    position = { line: cursor.line, column: cursor.column + 1 };
  }

  // Walk the top-level bracket pairs; SC IDE matches all bracket kinds with one counter.
  let i = 0;
  for (;;) {
    while (i < tokens.length && tokens[i].kind !== "open") i++;
    if (i >= tokens.length || !before(tokens[i], position)) return null;
    let j = i + 1;
    for (let level = 0; j < tokens.length; j++) {
      if (tokens[j].kind === "open") {
        level++;
      } else if (tokens[j].kind === "close") {
        if (level === 0) break;
        level--;
      }
    }
    if (j >= tokens.length) return null;
    const open = tokens[i];
    const close = tokens[j];
    const next = tokens[j + 1];
    const isRegion =
      open.char === "(" && open.column === 0 && close.char === ")" &&
      (!next || next.line !== close.line || next.char === ";");
    if (!before(close, position) && isRegion) {
      return { start: { line: open.line, column: open.column }, end: { line: close.line, column: close.column + 1 } };
    }
    i = j;
  }
}
