import githubDark from "@shikijs/themes/github-dark";
import { isRecord } from "sclang-rpc";

/** The name of the theme of the editor, which the configuration of VS Code selects. */
export const THEME = "sc-app";

/** The colors of the editor from the tokens of ui-components: the key of VS Code, then the custom property. */
const TOKEN_COLORS: Record<string, string> = {
  "editor.background": "--background",
  "editor.foreground": "--foreground",
  "editorCursor.foreground": "--foreground",
  "editor.lineHighlightBackground": "--card",
  "editorLineNumber.foreground": "--muted-foreground",
  "editorLineNumber.activeForeground": "--foreground",
  "editorError.foreground": "--destructive",
  "editorWidget.background": "--popover",
  "editorWidget.foreground": "--popover-foreground",
  "editorWidget.border": "--border",
  "editorHoverWidget.background": "--popover",
  "editorHoverWidget.foreground": "--popover-foreground",
  "editorHoverWidget.border": "--border",
  "editorSuggestWidget.background": "--popover",
  "editorSuggestWidget.foreground": "--popover-foreground",
  "editorSuggestWidget.border": "--border",
  "editorSuggestWidget.selectedBackground": "--accent",
  "list.hoverBackground": "--accent",
  focusBorder: "--ring",
  "input.background": "--input",
  "input.border": "--border",
  "input.foreground": "--foreground",
};

/** A color of CSS in oklch() or lab(): its space, its three components, and its alpha after a slash. */
const COLOR =
  /^\s*(oklch|lab)\(\s*(\S+)\s+(\S+)\s+(\S+?)\s*(?:\/\s*(\S+?)\s*)?\)\s*$/u;

type Rgb = [red: number, green: number, blue: number];

/** A component of a color, where `whole` is the value of 100%. */
function amount(text: string, whole: number): number {
  return text.endsWith("%")
    ? (Number(text.slice(0, -1)) / 100) * whole
    : Number(text);
}

/** The linear sRGB of an OKLCH color, by Björn Ottosson: https://bottosson.github.io/posts/oklab/ */
function oklchToLinear(lightness: number, chroma: number, hue: number): Rgb {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const long = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}

/**
 * The linear sRGB of a CIE Lab color of CSS, whose white is D50, by the sample code of CSS Color 4:
 * https://www.w3.org/TR/css-color-4/#color-conversion-code
 */
function labToLinear(lightness: number, a: number, b: number): Rgb {
  const kappa = 24389 / 27;
  const epsilon = 216 / 24389;
  const f1 = (lightness + 16) / 116;
  const f0 = a / 500 + f1;
  const f2 = f1 - b / 200;
  const x =
    (f0 ** 3 > epsilon ? f0 ** 3 : (116 * f0 - 16) / kappa) * (0.3457 / 0.3585);
  const y = lightness > kappa * epsilon ? f1 ** 3 : lightness / kappa;
  const z =
    (f2 ** 3 > epsilon ? f2 ** 3 : (116 * f2 - 16) / kappa) *
    ((1 - 0.3457 - 0.3585) / 0.3585);
  // D50 to D65 by Bradford, then XYZ to linear sRGB.
  const x65 =
    0.955473421488075 * x - 0.02309845494876471 * y + 0.06325924320057072 * z;
  const y65 =
    -0.0283697093338637 * x + 1.0099953980813041 * y + 0.021041441191917323 * z;
  const z65 =
    0.012314014864481998 * x - 0.020507649298898964 * y + 1.330365926242124 * z;
  return [
    (12831 / 3959) * x65 - (329 / 214) * y65 - (1974 / 3959) * z65,
    (-851781 / 878810) * x65 +
      (1648619 / 878810) * y65 +
      (36519 / 878810) * z65,
    (705 / 12673) * x65 - (2585 / 12673) * y65 + (705 / 667) * z65,
  ];
}

/** A number of 0 to 1 as two hex digits. */
function byte(value: number): string {
  return Math.round(Math.min(1, Math.max(0, value)) * 255)
    .toString(16)
    .padStart(2, "0");
}

/** The sRGB gamma of a linear channel. */
function gamma(linear: number): number {
  return linear <= 0.0031308
    ? 12.92 * linear
    : 1.055 * Math.max(0, linear) ** (1 / 2.4) - 0.055;
}

/**
 * The sRGB hex of a color of CSS in `oklch()` or `lab()`, which VS Code takes in a theme, with two more digits for an
 * alpha below 1. The sheet of ui-components holds its tokens in oklch(), and the CSS of the page turns them into
 * lab(). Undefined for any other value.
 */
export function colorToHex(value: string): string | undefined {
  const match = COLOR.exec(value);
  if (!match) {
    return undefined;
  }
  const [, space, first = "", second = "", third = "", alpha] = match;
  const linear =
    space === "oklch"
      ? oklchToLinear(
          amount(first, 1),
          amount(second, 0.4),
          Number(third.replace(/deg$/u, "")),
        )
      : labToLinear(
          amount(first, 100),
          amount(second, 125),
          amount(third, 125),
        );
  const opacity = alpha === undefined ? 1 : amount(alpha, 1);
  if (![...linear, opacity].every((number) => Number.isFinite(number))) {
    return undefined;
  }
  const rgb = `#${linear.map((channel) => byte(gamma(channel))).join("")}`;
  return opacity < 1 ? `${rgb}${byte(opacity)}` : rgb;
}

/** A theme of VS Code, as the extension of the editor registers it. */
export interface Theme {
  readonly name: string;
  readonly colors: Record<string, string>;
  readonly [key: string]: unknown;
}

/**
 * The theme of the editor: GitHub Dark, with the colors of the parts of the editor from the tokens that `read` gives
 * for the name of a custom property. The colors of the code stay those of GitHub Dark.
 */
export function tokenTheme(read: (property: string) => string): Theme {
  const base: unknown = githubDark;
  const theme = isRecord(base) ? base : {};
  const colors: Record<string, string> = {};
  if (isRecord(theme["colors"])) {
    for (const [key, color] of Object.entries(theme["colors"])) {
      if (typeof color === "string") {
        colors[key] = color;
      }
    }
  }
  for (const [key, property] of Object.entries(TOKEN_COLORS)) {
    const color = colorToHex(read(property));
    if (color !== undefined) {
      colors[key] = color;
    }
  }
  return { ...theme, name: THEME, colors };
}
