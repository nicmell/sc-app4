import { parseArgs } from "node:util";

export const USAGE = `usage: sclang-rpc-bridge <command>

  dev [--no-bridge]                      the bridge and the Rsbuild dev server of the plugin in this folder
  build --app [--app-dir DIR] [--watch]  the library of the plugin for the app, in dist/app or in DIR/plugins/<id>
  bridge                                 the bridge alone
  sclang                                 sclang -i rpc on the UDP port of the plugin

The settings of the bridge come from dev in the plugin.config.ts of this folder.`;

export type Command =
  | { name: "dev"; bridge: boolean }
  | { name: "build"; appDir: string | undefined; watch: boolean }
  | { name: "bridge" }
  | { name: "sclang" }
  | { name: "help" };

/** The command of the arguments after `sclang-rpc-bridge`. Throws on a command or an option it does not know. */
export function parseCommand(args: string[]): Command {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "no-bridge": { type: "boolean" },
      app: { type: "boolean" },
      "app-dir": { type: "string" },
      watch: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [name, ...rest] = positionals;
  if (values.help || name === undefined) return { name: "help" };
  if (rest.length > 0) throw new Error(`unexpected arguments: ${rest.join(" ")}`);
  if (values["no-bridge"] && name !== "dev") throw new Error("--no-bridge goes only with dev");
  if ((values.app || values["app-dir"] !== undefined || values.watch) && name !== "build") {
    throw new Error("--app, --app-dir and --watch go only with build");
  }
  switch (name) {
    case "dev":
      return { name, bridge: !values["no-bridge"] };
    case "build":
      if (!values.app) throw new Error("build needs --app: rsbuild build builds the page of the plugin alone");
      if (values["app-dir"] === "") throw new Error("--app-dir needs a folder");
      return { name, appDir: values["app-dir"], watch: values.watch ?? false };
    case "bridge":
    case "sclang":
      return { name };
    default:
      throw new Error(`unknown command ${name}`);
  }
}
