import assert from "node:assert/strict";
import { test } from "node:test";
import { regionAt } from "./region.ts";

// Text of the region around the cursor, marked by "|", or null.
function region(source) {
  const lines = source.split("\n");
  const line = lines.findIndex((l) => l.includes("|"));
  const column = lines[line].indexOf("|");
  lines[line] = lines[line].replace("|", "");
  const found = regionAt(lines, { line, column });
  if (!found) return null;
  const offset = (p) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.column;
  return lines.join("\n").slice(offset(found.start), offset(found.end));
}

test("a ( in column 0 and its ) on a line of its own make a region", () => {
  assert.equal(region("(\nvar a = 1;\na| + 1\n)"), "(\nvar a = 1;\na + 1\n)");
});

test("the cursor right before ( or right after ) is inside", () => {
  assert.equal(region("|(\nx\n)"), "(\nx\n)");
  assert.equal(region("(\nx\n)|"), "(\nx\n)");
});

test("the cursor on the line after the region is outside", () => {
  assert.equal(region("(\nx\n)\n|"), null);
});

test("only ; may follow the )", () => {
  assert.equal(region("(\nx|\n);"), "(\nx\n)");
  assert.equal(region("(\nx|\n).play;"), null);
});

test("the ( must be in column 0, and other code may follow it", () => {
  assert.equal(region(" (\nx|\n)"), null);
  assert.equal(region("(var a = 1;\na|\n)"), "(var a = 1;\na\n)");
});

test("comments after the brackets do not count as code", () => {
  assert.equal(region("( // start\nx|\n) // end"), "( // start\nx\n)");
  assert.equal(region("(\nx|\n) /* end */"), "(\nx\n)");
});

test("brackets in strings, symbols, characters and comments do not count", () => {
  const source = '(\n"(" ++ \'(\' ++ $( ++ $\\) /* ( */ // (\nx|\n)';
  assert.equal(region(source), source.replace("|", ""));
});

test("strings over several lines and nested comments are skipped", () => {
  const source = '(\n"a\n)"\n/* /* ) */ ) */\nx|\n)';
  assert.equal(region(source), source.replace("|", ""));
});

test("an operator swallows // as in SC IDE", () => {
  assert.equal(region("(\nx|\n1 +// (\n)"), null);
});

test("nested regions give the outermost", () => {
  assert.equal(region("(\n(\nx|\n)\n)"), "(\n(\nx\n)\n)");
});

test("the cursor between regions is outside both", () => {
  assert.equal(region("(\na\n)\nb|\n(\nc\n)"), null);
});

test("unbalanced brackets or other bracket kinds give no region", () => {
  assert.equal(region("(\nx|"), null);
  assert.equal(region("{\n(\nx|\n)\n}"), null);
});
