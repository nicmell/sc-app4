import { isRecord } from "sclang-rpc";

import type { ComponentType } from "react";
import type { Json } from "sclang-rpc";

/** The version of the contract between the app and a plugin, which the mf-manifest.json of a library carries. */
export const SDK_VERSION = 12;

/** The types of the fields of a widget. */
export const FIELD_TYPES = [
  "text",
  "number",
  "select",
  "radio",
  "variable",
] as const;

/** The props that the app keeps for itself: no field and no default prop takes their names. */
export const RESERVED_PROPS = ["id", "layout"] as const;

/** A choice of a `select` or `radio` field. */
export interface Option {
  label: string;
  value: string | number | boolean;
}

/**
 * A field of a widget: how the app edits one of its props. `number` with `optional` gives null for an empty input,
 * and `variable` gives the name of an environment variable of sclang.
 */
export type WidgetField =
  | { type: "text"; label?: string }
  | {
      type: "number";
      label?: string;
      min?: number;
      max?: number;
      step?: number;
      optional?: boolean;
    }
  | { type: "select" | "radio"; label?: string; options: readonly Option[] }
  | { type: "variable"; label?: string };

/** The fields that can edit a prop whose type is `Value`. */
export type FieldOf<Value> =
  | (string extends Value
      ? { type: "text" | "variable"; label?: string }
      : never)
  | (number extends Value
      ? {
          type: "number";
          label?: string;
          min?: number;
          max?: number;
          step?: number;
          optional?: null extends Value ? boolean : false;
        }
      : never)
  | {
      type: "select" | "radio";
      label?: string;
      options: readonly {
        label: string;
        value: Extract<Value, Option["value"]>;
      }[];
    };

/** The modules that the library of a plugin shares with the page of the app, which gives the one copy of each. */
export const SHARED_MODULES = [
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "sclang-rpc",
  "sclang-rpc/react",
  "ui-components",
] as const;

export type SharedModule = (typeof SHARED_MODULES)[number];

/**
 * A widget in the data of the app in the mf-manifest.json of a library, at `metaData.scApp.widgets[id]`. Its expose is
 * `./<id>`, which `loadRemote("<plugin id>/<id>")` loads: a module whose default export is the component.
 */
export interface ManifestWidget {
  title: string;
  fields: Record<string, WidgetField>;
  defaultProps: Record<string, Json>;
}

/** The data of the app in the mf-manifest.json of the library of a plugin, at `metaData.scApp`. */
export interface PluginMetaData {
  /** The version of the contract that the library follows. */
  sdkVersion: number;
  /** The folders of the library that the app gives to sclang with --include-path, relative to the manifest. */
  includePaths: string[];
  /** The widgets, by their ids, in the order of plugin.config.ts. */
  widgets: Record<string, ManifestWidget>;
}

type Letter =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z";

/**
 * The id of a widget, a key of `widgets`, which starts with a letter. `sclang-rpc-cli lib` checks its other characters.
 * Why: docs/plugins.md, plugin.config.ts.
 */
export type WidgetId = `${Letter | Uppercase<Letter>}${string}`;

/**
 * What a plugin author writes: a React component, which the app renders in its own tree, with its fields and its
 * default props. `defineWidget` ties fields, defaults and the props of the component.
 */
export interface Widget<Props> {
  title: string;
  // Without NoInfer, tsc infers Props from defaults that fit the component, and drops the props without a default.
  fields?: NoInfer<{ [Name in keyof Props]?: FieldOf<Props[Name]> }>;
  defaultProps?: NoInfer<Props>;
  /** The module of the component, such as `async () => await import("./src/Freq.tsx")`. The app renders its default export. */
  component: () => Promise<{ default: ComponentType<Props> }>;
}

/** A widget of `PluginConfig.widgets`, with the type of its props erased. */
export interface PluginWidget {
  title: string;
  fields?: { [name: string]: WidgetField | undefined };
  defaultProps?: object;
  component: () => Promise<{ default: unknown }>;
}

/** The plugin.config.ts at the root of a plugin, which the CLI reads in Node to build its library and its manifest. */
export interface PluginConfig {
  id: string;
  /**
   * The folders of the sclang code of the plugin, relative to its root. The library holds a copy of each, and the app
   * gives them to sclang with --include-path.
   */
  includePaths?: string[];
  /** The widgets, by their ids, in the order of the plugin panel. */
  widgets: Record<WidgetId, PluginWidget>;
}

function isOptional(value: unknown, type: "string" | "number" | "boolean") {
  return value === undefined || typeof value === type;
}

function isOption(value: unknown): value is Option {
  return (
    isRecord(value) &&
    typeof value["label"] === "string" &&
    ["string", "number", "boolean"].includes(typeof value["value"])
  );
}

/** Whether `value` is a field of a widget, with the members of its type. */
export function isWidgetField(value: unknown): value is WidgetField {
  if (!isRecord(value) || !isOptional(value["label"], "string")) {
    return false;
  }
  switch (value["type"]) {
    case "text":
    case "variable": {
      return true;
    }
    case "number": {
      return (
        ["min", "max", "step"].every((key) =>
          isOptional(value[key], "number"),
        ) && isOptional(value["optional"], "boolean")
      );
    }
    case "select":
    case "radio": {
      const options = value["options"];
      return (
        Array.isArray(options) && options.every((option) => isOption(option))
      );
    }
    default: {
      return false;
    }
  }
}

/** A plugin of the plugins folder of the app: its id, and the URL of its folder on the server of the app. */
export interface CatalogEntry {
  id: string;
  url: string;
}

/** The configuration of a plugin, with its types, like `defineConfig` of Rsbuild. */
export function definePlugin(config: PluginConfig): PluginConfig {
  return config;
}

/** A widget whose fields and default props tsc checks against the props of its component. */
export function defineWidget<
  Props extends { [Name in keyof Props]: Json | undefined },
>(widget: Widget<Props>): Widget<Props> {
  return widget;
}
