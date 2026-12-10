import { realpathSync } from "node:fs";
// rslint-disable-next-line node/no-unsupported-features/node-builtins -- Experimental in Node 24, and the probe needs its hooks in the thread of the import().
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

import { errorMessage, isRecord } from "sclang-rpc";

import { isSlot, SLOTS } from "./plugin.ts";

import type { SlotId } from "./plugin.ts";

/** A widget of plugin.config.ts, with the module that its `component` imports. */
export interface WidgetModule {
  id: string;
  slot: SlotId;
  title: string;
  /** The specifier of the import() of `component`, relative to plugin.config.ts. */
  module: string;
}

/** The module that answers each import of a probe, so that no component loads in Node. */
const STUB = "data:text/javascript,export default null";

/** The id of a widget, which names its expose and the file of that expose. Why: docs/plugins.md, plugin.config.ts. */
const WIDGET_ID = /^[A-Za-z][\w.-]*$/u;

function isFunction(value: unknown): value is () => unknown {
  return typeof value === "function";
}

/** The specifiers that `component` imports from the module at `url`, which a hook of Node answers with a stub. */
async function importsOf(
  component: () => unknown,
  url: string,
): Promise<string[]> {
  const specifiers: string[] = [];
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      // The loadConfig of Rsbuild imports the file with a query, for a fresh load.
      if (context.parentURL?.split("?")[0] !== url) {
        return nextResolve(specifier, context);
      }
      specifiers.push(specifier);
      return { url: STUB, shortCircuit: true };
    },
  });
  try {
    await component();
  } finally {
    hooks.deregister();
  }
  return specifiers;
}

/** The widget `id` of the plugin.config.ts at `url`, with its module. Throws on a widget that is not valid. */
async function widgetModule(
  id: string,
  widget: unknown,
  url: string,
): Promise<WidgetModule> {
  if (!WIDGET_ID.test(id)) {
    throw new Error(
      `the id of the widget ${JSON.stringify(id)} must hold letters, digits, dots, underscores and dashes, with a letter first`,
    );
  }
  if (!isRecord(widget)) {
    throw new TypeError(`the widget ${id} must be an object`);
  }
  const { slot, title, component } = widget;
  if (!isSlot(slot)) {
    throw new Error(
      `the widget ${id} names the slot ${String(slot)}, and the slots are ${SLOTS.join(", ")}`,
    );
  }
  if (typeof title !== "string") {
    throw new TypeError(`the title of the widget ${id} must be a string`);
  }
  if (!isFunction(component)) {
    throw new TypeError(
      `the component of the widget ${id} must be a function that imports its module`,
    );
  }
  const specifiers = await importsOf(component, url);
  const [module] = specifiers;
  if (specifiers.length !== 1 || module === undefined) {
    throw new Error(
      `the component of the widget ${id} must import one module from plugin.config.ts, and it imports ${specifiers.length}`,
    );
  }
  return { id, slot, title, module };
}

/**
 * The widgets of the plugin.config.ts at `file`, from the `widgets` of its default export, each with the module that
 * its `component` imports. Each `component` runs in Node, and no module loads. Throws with the path of the file on a
 * widget that is not valid, and on a `component` that imports other than one module of its own.
 */
export async function widgetModules(
  file: string,
  widgets: unknown,
): Promise<WidgetModule[]> {
  try {
    if (!isRecord(widgets)) {
      throw new TypeError(
        "widgets must be an object, keyed by the ids of the widgets",
      );
    }
    // Node names a module by its real path: on macOS, the temporary folder /var is a link to /private/var.
    const url = pathToFileURL(realpathSync(file)).href;
    const modules: WidgetModule[] = [];
    for (const [id, widget] of Object.entries(widgets)) {
      modules.push(await widgetModule(id, widget, url));
    }
    return modules;
  } catch (error) {
    throw new Error(`${file}: ${errorMessage(error)}`, { cause: error });
  }
}
