import { parseArgs } from "node:util";

export const USAGE = `usage: sclang-rpc-bridge <command>

  dev [--frontend-only]   the Rsbuild dev server of the plugin in this folder, and the bridge unless --frontend-only
  build [--frontend-only] the page of the plugin in dist/frontend, and its server in dist/server unless --frontend-only
  lib [--watch]           the library of the plugin for the app, in dist/lib, and again at each change with --watch
  bridge                  the bridge alone
  sclang                  sclang -i rpc on the UDP port of the plugin

The settings of the bridge come from bridge in the plugin.config.ts of this folder.`;

export type Command =
  | { name: "dev"; bridge: boolean }
  | { name: "build"; server: boolean }
  | { name: "lib"; watch: boolean }
  | { name: "bridge" }
  | { name: "sclang" }
  | { name: "help" };

/** The command of the arguments after `sclang-rpc-bridge`. Throws on a command or an option it does not know. */
export function parseCommand(args: string[]): Command {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "frontend-only": { type: "boolean" },
      watch: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [name, ...rest] = positionals;
  if (values.help || name === undefined) return { name: "help" };
  if (rest.length > 0) throw new Error(`unexpected arguments: ${rest.join(" ")}`);
  if (values["frontend-only"] && name !== "dev" && name !== "build") throw new Error("--frontend-only goes only with dev and build");
  if (values.watch && name !== "lib") throw new Error("--watch goes only with lib");
  switch (name) {
    case "dev":
      return { name, bridge: !values["frontend-only"] };
    case "build":
      return { name, server: !values["frontend-only"] };
    case "lib":
      return { name, watch: values.watch ?? false };
    case "bridge":
    case "sclang":
      return { name };
    default:
      throw new Error(`unknown command ${name}`);
  }
}
