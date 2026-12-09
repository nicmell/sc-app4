import assert from "node:assert/strict";

import { test } from "@rstest/core";

import { colorToHex, tokenTheme } from "./theme.ts";

test("colorToHex gives the sRGB of a token in oklch(), as in the sheet, and in lab(), as the page computes it, with its alpha", () => {
  // The hex values that Tailwind 4 gives for neutral-950, sky-700, sky-800 and red-400.
  assert.deepEqual(
    [
      "oklch(1 0 0)",
      "oklch(0.145 0 0)",
      "oklch(50% .134 242.749)",
      "lab(2.75381% 0 0)",
      "lab(35.164% -9.57692 -34.4068)",
      "lab(63.7053% 60.745 31.3109)",
      " lab(100% 0 0 / .1)",
    ].map((value) => colorToHex(value)),
    [
      "#ffffff",
      "#0a0a0a",
      "#0069a8",
      "#0a0a0a",
      "#00598a",
      "#ff6467",
      "#ffffff1a",
    ],
  );
});

test("the theme takes the colors of the editor from the tokens", () => {
  const tokens: Record<string, string> = {
    "--background": "lab(2.75381% 0 0)",
    "--popover": "oklch(0.5 0.134 242.749)",
  };
  const { colors } = tokenTheme((name) => tokens[name] ?? "");
  assert.equal(colors["editor.background"], "#0a0a0a");
  assert.equal(colors["editorWidget.background"], "#0069a8");
});
